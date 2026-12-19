---
title: "Real-time: channel, live and sse"
---

# Real-time: channel, live and sse

WebSockets through a route's `socket` export and the browser `socket()` (or the lower-level `channel()`), server-sent events through `sse()` on the server and `live()` in the browser.

## API

WebSocket client, from `@fast/core` or `@fast/core/client`:

```ts
function channel<T extends { send: ...; receive: ... }>(
  url: string,
  options?: ChannelOptions
): ChannelConnection<T>

interface ChannelConnection<T> {
  state: State<ConnectionState>;                  // "connecting" | "open" | "closed" | …
  connected: Computed<boolean>;
  send<K extends keyof T["send"]>(event: K, data: T["send"][K]): void;
  on<K extends keyof T["receive"]>(event: K, handler: (data: T["receive"][K]) => void): () => void;
  close(): void;
  reconnect(): void;
}

interface ChannelOptions {
  reconnect?: { maxAttempts?; initialDelay?; maxDelay?; jitter? };  // defaults 10, 500ms, 30s
  queue?: { enabled?; maxSize?; strategy?: "drop-oldest" | "drop-newest" | "error" };
  heartbeat?: { interval?; timeout? };
}
```

SSE server, from `@fast/core/server`:

```ts
function sse(handler: SseHandler, options?: { heartbeatMs?: number }): RouteHandler;

type SseHandler = (emit: EmitFunction, context: SseContext) => Cleanup | Promise<Cleanup>;
type EmitFunction = (
  event: string,
  data: unknown,
  options?: { id?: string; retry?: number },
) => void;
interface SseContext {
  lastEventId: string | null;
  request: Request;
  close: () => void;
}
```

SSE client, from `@fast/core/client`:

```ts
function live(url: string, options?: { reconnect?: Partial<ReconnectOptions> }): LiveConnection;

interface LiveConnection {
  data: State<unknown>;
  state: State<ConnectionState>;
  connected: Computed<boolean>;
  on(eventName: string, handler: (data: unknown) => void): () => void;
  close(): void;
  reconnect(): void;
}
```

Server side, a WebSocket is the `socket` export of any route file, beside its page and methods:

```ts
export const socket = defineSocket({
  receive?: StandardSchema,   // client to server; failures are answered, never delivered
  send?: StandardSchema,      // server to client; checked before sending
  upgrade?(ctx) {},           // throw error(401) to refuse; the return value is ws.data
  open?(ws) {}, message?(ws, msg) {}, close?(ws, code, reason) {},
});
publish(topic, data);         // from any handler, loader or rpc
socket(path, { params?, query?, reconnect? }) // browser: status and last are state()
```

`ws.send`, `ws.broadcast` (everyone else in the topic) and `ws.broadcastAll` (everyone) take values and send JSON. The upgrade request runs the `_middleware.ts` chain covering its URL.

`receive` and `send` take any Standard Schema, or `typed<T>()` to declare the message type with no schema and no run-time check. Either way `ws.data` stays inferred from `upgrade`, which passing type arguments to `defineSocket<In, Out>()` would lose:

```ts
import { defineSocket, typed } from "@fast/core";

export const socket = defineSocket({
  receive: typed<{ text: string }>(),
  send: typed<{ from: string; text: string }>(),
  upgrade: () => ({ name: "guest" }),
  open(ws) {
    ws.join("chat");
  },
  message(ws, msg) {
    ws.broadcastAll("chat", { from: ws.data.name, text: msg.text });
  },
});
```

`publish()` is typed from the sockets. A topic a socket joins or broadcasts to by a string literal, or a module-level `const` holding one, is listed in `.fast/routes.d.ts` with that socket's `send` type, so a typo or a wrong message fails `tsc`. A topic two sockets use takes either one's message. A name built at run time (`` `room:${id}` ``) is not listed and takes any message. At run time `publish()` passes the message through the `send` schema of the sockets that joined the topic, as `ws.broadcast` does, and throws when none accepts it. Only a topic some socket has joined in this server process is checked: `publish()` to a topic no socket has joined yet, or one every socket has left and the server has since forgotten, sends the message as plain JSON with no schema check. Nobody receives it then, but a wrong message is not caught there either; `tsc` still checks a literal topic.

```ts
publish("chat", { from: "system", text: "Deploy finished" }); // checked against chat's send type
publish("chta", { from: "system", text: "typo" }); // type error: no socket uses chta
publish(`room:${id}`, anything); // dynamic: any message
```

| Function                       | Recipients                         |
| ------------------------------ | ---------------------------------- |
| `broadcast(topic, message)`    | Every subscriber except the sender |
| `broadcastAll(topic, message)` | Every subscriber, sender included  |

## Why

**Two transports because they solve different problems.** SSE is one-directional, runs over plain HTTP, reconnects on its own, and survives proxies that mangle WebSocket upgrades. If the server is the only one talking, SSE is less to go wrong. WebSockets are for genuine two-way traffic: typing indicators, presence, anything where the client sends as often as it receives.

**Connection state is a signal, not a callback.** `state` and `connected` are reactive, so "Reconnecting…" in the UI is a `<Show when={compute(() => !ws.connected.value)}>` rather than a subscription you have to clean up.

**The send queue exists because reconnects are normal.** A message sent while the socket is down would otherwise be silently dropped. Queueing it and flushing on reconnect is what users expect, and `strategy` decides what happens when the queue fills: drop the oldest, drop the newest, or throw. Making that explicit rather than picking one is deliberate, because a chat app and a telemetry feed want opposite answers.

**Heartbeats exist because idle connections die quietly.** Proxies and load balancers close connections that go silent, and neither end is told. The SSE handler writes a `:heartbeat` comment every 25 seconds, which is inert to the client and enough to keep the path open. `channel()` has its own ping and a timeout that triggers a reconnect.

**`lastEventId` is the replay mechanism.** The browser sends `Last-Event-ID` automatically on an SSE reconnect, so a handler that emits events with `id` can replay what the client missed. Without it, every reconnect leaves a gap.

**`broadcast` excludes the sender because the alternative was a bug.** Publishing to a topic the sender is subscribed to echoes their own message back, and a client that optimistically rendered it then shows it twice. The two functions exist so the choice is visible at the call site.

## How to use

A WebSocket endpoint:

```ts
// routes/live.ts
// WebSocket at /live - the two-way half of realtime.
//
// SSE (/api/stream) carries server-to-client events. This carries what only a
// socket can: who is here and who is typing, which are per-connection facts the
// server cannot derive from a database write.
import { defineSocket, publish } from "@fast/core";

import { subscribeRiffEvents } from "../lib/events";

const ROOM = "riffline";

interface LiveMessage {
  event?: string;
  data?: { handle?: string };
}

/** Viewers currently connected, published on every join and leave. */
let viewers = 0;

// Subscribed on first connection. publish() reaches the room without holding a
// socket, which is what used to need a Set of live wrappers.
let bridge: Promise<() => Promise<void>> | null = null;
function ensureBridge(): void {
  bridge ??= subscribeRiffEvents((event) => {
    publish(ROOM, { event: event.type, data: event });
  });
}

export const socket = defineSocket({
  open(ws) {
    ensureBridge();
    ws.join(ROOM);
    viewers += 1;
    publish(ROOM, { event: "presence:count", data: { viewers } });
  },
  message(ws, message) {
    if (typeof message !== "object" || message === null) return;
    const parsed = message as LiveMessage;
    if (parsed.event !== "typing:start" && parsed.event !== "typing:stop") return;
    ws.broadcast(ROOM, { event: parsed.event, data: { handle: parsed.data?.handle ?? "someone" } });
  },
  close() {
    // Never below zero: a close can arrive for a socket that failed to open.
    viewers = Math.max(0, viewers - 1);
    publish(ROOM, { event: "presence:count", data: { viewers } });
  },
});
```

The client:

```tsx
// routes/_layout.tsx
import { socket } from "@fast/core";

// Presence, over the socket exported by routes/live.ts. Everything
// server-to-client that is not per-connection goes over SSE.
const live = socket("/live");
live.last.subscribe((frame) => {
  const message = frame as { event?: string; data?: { viewers?: number } } | undefined;
  if (message?.event === "presence:count" && typeof message.data?.viewers === "number") {
    viewers.value = message.data.viewers;
  }
});
```

An SSE endpoint with replay:

```ts
// routes/events.ts
export const GET = sse(async (emit, { lastEventId }) => {
  if (lastEventId) {
    for (const e of await eventsSince(lastEventId)) emit(e.type, e.data, { id: e.id });
  }
  const unsub = bus.on("*", (e) => emit(e.type, e.data, { id: e.id }));
  return () => unsub();
});
```

The client:

```tsx
const feed = live("/events");
feed.on("riff:created", (riff) => { ... });
```

Always return the cleanup function from an `sse` handler. It runs on disconnect, and without it every dropped connection leaks a subscription.

### When a connection closes

A `socket()`, `channel()` or `live()` opened while a component renders belongs to the part of the page that component sits in: a `<Show>` or `<Switch>` branch, a `<For>` row, an `Outlet` page or layout, a `<Lazy>`, or the app root. When that part goes, Fast calls its `close()`: the socket or event stream is closed, a pending reconnect is cancelled, and the server sees the disconnect (its `close` hook runs, the viewer count drops). Navigating to another page closes what the old page opened; the layout's connections stay open while the layout does. Content the server rendered and the browser hydrated behaves the same. Handlers added with `on()` go with the connection.

A connection opened outside every component, at module level as in the layout example above, lives as long as the page. Call `close()` yourself when you are done with it. On the server nothing connects, so there is nothing to close.

```tsx
<Show when={chatOpen}>
  <ChatPanel /> {/* its channel() closes when the panel does */}
</Show>
```

## Compared with

|                       | Fast                                                                                       | Next.js                                                                         | Astro                          | TanStack Start             |
| --------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------ | -------------------------- |
| WebSocket server      | `socket` export on a route file, built in                                                  | Not supported on Vercel's default runtime. Separate server, or a hosted service | Not built in                   | Not built in               |
| WebSocket client      | `socket()` typed from the route map, or `channel()`, both with reconnect, queue, heartbeat | Bring your own                                                                  | Bring your own                 | Bring your own             |
| SSE server            | `sse()` handler with heartbeat and replay                                                  | A route returning a `ReadableStream`, hand-rolled                               | An endpoint returning a stream | A route returning a stream |
| SSE client            | `live()` with reconnect                                                                    | `EventSource` directly                                                          | `EventSource`                  | `EventSource`              |
| Reconnect and backoff | Built in, jittered                                                                         | Yours                                                                           | Yours                          | Yours                      |

This is the area where Fast's batteries-included stance pays the most, and the comparison is not close. The others can all do SSE, because SSE is a route returning a stream, but none provides the heartbeat, the `Last-Event-ID` replay hook, or a reconnecting client; you write those each time. WebSockets in Next are harder still, because the serverless deployment target most Next apps use cannot hold a connection open, so the usual answer is a third-party service.

Bun is what makes this cheap for Fast: `Bun.serve` has native WebSocket support with pub/sub topics, so `broadcast` is one call rather than a connection registry you maintain.

The counterweight is maturity. A hosted realtime service gives you presence, history, horizontal scaling across processes, and an operational dashboard. `broadcast` publishes within one server process; two processes behind a load balancer do not see each other's messages without a shared bus behind them.

## Examples

A live feed that prepends new riffs:

```tsx
const feed = query(() => loadFeed(), { key: "feed" });
const ws = channel<{ send: {}; receive: { "riff:created": Riff } }>("/live");

ws.on("riff:created", (riff) => {
  feed.mutate([riff, ...(feed.data.peek() ?? [])]);
});
```

Reaction counts updated in place:

```tsx
ws.on("reaction", ({ riffId, kind, count }) => {
  const riff = riffs.find((r) => r.id === riffId);
  if (riff) riff.reactions[kind] = count; // store(), so one text node updates
});
```

Connection status, tolerant of a flaky network:

```tsx
const ws = channel("/live", {
  reconnect: { maxAttempts: 20, initialDelay: 250, maxDelay: 10_000, jitter: true },
  queue: { enabled: true, maxSize: 50, strategy: "drop-oldest" },
  heartbeat: { interval: 15_000, timeout: 5_000 },
});
```

SSE for a one-way notification stream, which does not need a socket:

```ts
export const GET = sse(async (emit, { request }) => {
  const user = await requireUser(request);
  const unsub = notifications.on(user.id, (n) => emit("notification", n, { id: n.id }));
  return () => unsub();
});
```
