# PRD-26: live() SSE Primitive

## Overview

`live()` is the client-side SSE primitive. It establishes a persistent Server-Sent Events connection, exposes reactive state (`data`, `state`, `connected`), supports named event channels via `on()`, and implements reliability mechanisms: Last-Event-ID replay, heartbeat, and exponential backoff reconnection.

## Goals

- Simple, reactive SSE client requiring minimal configuration
- Named event channels for structured real-time communication on a single connection
- Production-grade reliability: replay, heartbeat, exponential backoff
- Matching server-side `sse()` handler that integrates with Elysia route handlers

## API Surface

### Client: live()

```ts
import { live } from 'fast/client'

const stream = live('/api/events')

// Reactive state
stream.data      // store<unknown> — latest data from unnamed events
stream.state     // store<'connecting' | 'open' | 'closed'>
stream.connected // compute<boolean>

// Named event channels
stream.on('user-joined', (data) => { /* ... */ })
stream.on('message', (data) => { /* ... */ })

// Control
stream.close()
stream.reconnect()
```

### Server: sse()

```ts
// pages/events/route.ts
export const GET = sse(async (emit, { lastEventId, request }) => {
  // Replay missed events if reconnecting
  if (lastEventId) {
    const missed = await getMissedEvents(lastEventId)
    for (const event of missed) {
      emit(event.type, event.data, { id: event.id })
    }
  }

  // Subscribe to real-time events
  const unsub = eventBus.on('*', (event) => {
    emit(event.type, event.data, { id: event.id })
  })

  // Cleanup on disconnect
  return () => unsub()
})
```

### emit() Signature

```ts
emit(event: string, data: unknown, options?: { id?: string, retry?: number }): void
```

## Reliability Features

### Last-Event-ID Replay

- Server auto-sends event IDs when `id` option is provided to `emit()`
- On reconnect, browser sends `Last-Event-ID` header automatically
- Server handler receives `lastEventId` in context and replays missed events

### Heartbeat

- Server sends SSE comment (`: heartbeat`) every 25 seconds
- Prevents proxy timeout on idle connections
- Client detects missing heartbeats and triggers reconnect

### Exponential Backoff Reconnection

```ts
const stream = live('/api/events', {
  reconnect: {
    maxAttempts: 10,
    initialDelay: 1000,    // ms
    maxDelay: 30000,       // ms
    jitter: true,
  }
})
```

- Reconnection delay doubles each attempt (jitter adds ±20%)
- `stream.state` transitions: `'closed'` → `'connecting'` → `'open'`
- After `maxAttempts`, state becomes `'closed'` permanently

## Constraints

- `live()` must use native EventSource API (no polyfill bundled)
- Server `sse()` handler must set correct SSE headers (`Content-Type: text/event-stream`, `Cache-Control: no-cache`)
- Each named `on()` listener must be removable (return an unsubscribe function)
- `emit()` must not throw if the client has disconnected; handle gracefully

## Out of Scope

- Binary data over SSE (text/JSON only)
- Broadcast to multiple clients (use WebSocket channels — PRD-27)
- SSE authentication (use cookies/headers in the EventSource request)
