# PRD-83 solution note: full request and response details

## What shipped

- **Capture** (`cli/src/studio/details.ts`). For every traced request the dev
  server keeps method, URL, every header with its value, the cookies and the body,
  and the response's status, headers and body. The fetch wrapper clones the request
  before the app reads it and the response after it is returned, and hands the
  copies to an `afterResponse` hook, so capture never delays or changes either.
  Bodies are read up to 256 KB and for at most 2 s (an SSE stream is cut off and
  marked truncated); binary bodies keep their size and type only.
- **Decoded rpc.** For `/__fast/rpc` the details also hold the decoded arguments and
  the decoded value or error.
- **Store and API.** Last 200 requests in memory, dev server with Studio only, at
  `GET /__studio/api/traces/:id/details` (404 once dropped).
- **Requests view** (`ui/exchange.tsx`). Request and Response cards under the
  waterfall: Headers, Cookies and Body (Arguments and Returned for an rpc call, with
  the raw body a tab away). JSON is pretty-printed, every body has a Copy, and copy
  as curl now uses the real URL, headers and body.

## Decisions

- **Traces still hold no values.** The details sit beside them, so the planned
  Claude Code bridge, which reads traces, sees no bodies or cookie values unless a
  later PRD decides it should. The e2e spec checks a trace stays free of the body
  and cookie it carried.
- `withTracing` takes a hooks object (`beforeApp`, `afterResponse`) instead of
  growing positional parameters.

## Verification

- `bun run test` and `bun run check` clean; new unit tests for capped reading (cap,
  endless stream, binary, empty), full details of a POST and a page, decoded rpc
  values and errors, the bounded store, the endpoint, and the wrapper handing over
  copies while the app reads its own body.
- Playwright: a JSON POST shows its body, headers, cookies with values and response;
  an rpc call opens on its decoded Arguments and Returned. Checked against riffline
  in both themes.
