# PRD-27: channel() WebSocket Primitive

## Overview

`channel()` is the client-side WebSocket primitive. It wraps Bun's native WebSocket via Elysia, supports typed bidirectional events, message queuing during disconnection, ping/pong heartbeat, and exponential backoff reconnection. `ws.ts` files define server-side handlers and are auto-registered in Elysia.

## Goals

- Typed, event-based WebSocket API for bidirectional real-time communication
- File-based server handler registration with zero manual setup
- Pub-sub room support via Bun's native WebSocket pub-sub
- Reliable delivery via message queuing during transient disconnects
- Self-healing connections via ping/pong heartbeat and auto-reconnect

## API Surface

### Client: channel()

```ts
import { channel } from 'fast/client'

const ws = channel<{
  // Outgoing (client → server)
  send: { 'chat:message': { text: string }; 'user:typing': {} }
  // Incoming (server → client)
  receive: { 'chat:message': { text: string; userId: string }; 'user:joined': { userId: string } }
}>('/ws/chat')

// Send typed event to server
ws.send('chat:message', { text: 'Hello' })

// Listen for typed events from server
ws.on('chat:message', ({ text, userId }) => { /* ... */ })
ws.on('user:joined', ({ userId }) => { /* ... */ })

// Reactive state
ws.state     // store<'connecting' | 'open' | 'closed'>
ws.connected // compute<boolean>

// Control
ws.close()
ws.reconnect()
```

### Server: ws.ts Handler

```
pages/
  chat/
    ws.ts    → /ws/chat WebSocket endpoint
```

```ts
// pages/chat/ws.ts
export const open = ({ ws }) => {
  ws.join('chat-room')
}

export const message = ({ ws, data }) => {
  const event = JSON.parse(data)
  ws.broadcast('chat-room', JSON.stringify({
    event: 'chat:message',
    data: { text: event.data.text, userId: ws.data.userId },
  }))
}

export const close = ({ ws, code, reason }) => {
  ws.broadcast('chat-room', JSON.stringify({ event: 'user:left', data: { userId: ws.data.userId } }))
}
```

### Pub-Sub API (server ws context)

```ts
ws.join(room: string): void
ws.leave(room: string): void
ws.broadcast(room: string, data: string | BufferSource): void
```

## Message Queue Configuration

```ts
const ws = channel('/ws/chat', {
  queue: {
    enabled: true,
    maxSize: 100,
    strategy: 'drop-oldest',  // 'drop-oldest' | 'drop-newest' | 'error'
  },
  reconnect: {
    maxAttempts: 10,
    initialDelay: 500,
    maxDelay: 30000,
    jitter: true,
  },
  heartbeat: {
    interval: 30000,
    timeout: 5000,
  },
})
```

## Constraints

- `channel()` wraps native WebSocket API — no third-party client library
- All messages are JSON-encoded with `{ event: string, data: unknown }` envelope
- `ws.broadcast` must not echo back to the sender unless explicitly targeting own connection
- Server handler exports are optional — unimplemented hooks are silently ignored
- `ws.ts` and `route.ts` at the same path must not conflict (different URL prefix: `/ws/` vs route path)

## Out of Scope

- Binary message support (text/JSON only in this PRD)
- Per-connection authentication (use cookies set before WS handshake)
- WebSocket subprotocols
