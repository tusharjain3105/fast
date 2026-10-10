# PRD - PRD-65: Studio Requests: full request and response details

**Type:** feature
**Services:** `@fast/cli` (Studio, dev server)
**Approved:** 2026-10-10

## Overview

Requests (PRD-63) shows a trace's spans, route and sizes, but not what was sent or
what came back. In development a developer wants all of it: every header with its
value, the cookies, the request body and the response body. This PRD captures them
for each traced request and shows them in Requests.

## Background

- PRD-63 kept traces to names, timings and SQL text, with no values, because the
  planned Claude Code bridge will hand traces to a model. That boundary stays:
  traces are unchanged. Details live in a separate store that only the Studio UI
  reads.
- Bodies can be large (pages are HTML) or never end (SSE). Capture has to be capped
  in size and time and must never delay the response.
- An rpc request body is codec-encoded (`{ id, args }` with tagged values), and so
  is its response. Shown raw it is hard to read; decoded it is the arguments and the
  value the function returned.

## Functional requirements

**FR1 Capture.** For every traced request the dev server keeps, keyed by trace id:
request method, URL, all headers (cookies included, with values) and body; response
status, all headers and body. Each body is captured up to 256 KB (marked truncated
beyond that), and a response body is read for at most 2 s (so a stream is cut off,
marked truncated). Binary bodies are kept as their size and type only. Capture
happens after the response has gone, from clones, so it never delays or alters it.

**FR2 Decoded rpc.** For `/__fast/rpc`, the details also hold the function's
decoded arguments and its decoded return value or error, alongside the raw bodies.

**FR3 Store and API.** A bounded in-memory store (200 requests, oldest dropped),
never written to disk and only in a dev server with Studio on. Served at
`GET /__studio/api/traces/:id/details`; 404 once dropped. Traces themselves are
unchanged.

**FR4 Requests view.** Under the waterfall, **Request** and **Response** cards, each
with **Headers** and **Body** tabs (Request also **Cookies**). JSON is pretty-printed;
an rpc shows **Arguments** and **Returned** decoded, with the raw body a tab away.
Truncated and binary bodies say so. Copy buttons for each body, and copy as curl
uses the real headers and body.

## Non functional requirements

- Never delays a response: capture runs after it is returned.
- Dev only, in memory only. A built server has no details store (checked by the
  production spec that already asserts no trace API).
- The Claude Code bridge (future) reads traces, not details, unless a later PRD says
  otherwise.

## Out of scope

- Rendering HTML responses as a page preview.
- Request bodies of websocket messages.
