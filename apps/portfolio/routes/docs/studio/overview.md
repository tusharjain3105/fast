---
title: "Fast Studio"
---

# Fast Studio

Fast Studio is the built-in development dashboard: one live model of your running app,
built from the requests it answers.

## Getting started

Studio starts automatically with the dev server, **same-origin**, on the same port as
your app. There is no second process to launch.

```bash
bun run dev
```

Open **http://localhost:3000/__studio**.

See [Open Fast Studio](/docs/getting-started/studio) in the Get Started section for a
full walkthrough.

Every dev page also carries the [mini studio](#mini-studio), a small overlay in the corner
of your app, and `fast studio` shows the app live in its App area (see [Live view](#live-view)).

## Mini studio

With Studio on, `fast dev` adds the mini studio to every page it serves: a pill in a corner
with the route, the render mode with its server time, and a green dot that shows the hot
update socket is connected.
It lives in a shadow root, so your CSS cannot reach it and its CSS cannot reach your page,
and it adds nothing to your app's DOM outside its own host element. Drag the pill to any
corner; the corner is remembered.

It reacts to what you do:

| When                                                                | It shows                                                                                                                                                                |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| After a click, input, change, submit or key press                   | For 4 seconds, the action, a client, server and client bar, and "N patches · T ms". Click it for the chain.                                                             |
| A hot update applied                                                | The pill reads "<file> swapped · N signals kept" in place of the route.                                                                                                 |
| A server function or route call fails with a 5xx, or gets no answer | A card that opens by itself with the status, the message and "See request". When the failure has a source location, it also shows the `file:line` and "Open in editor". |
| A hydration mismatch                                                | The server and browser values side by side, with the node's `file:line`.                                                                                                |

Open the pill for three tabs:

- **Last action**: the causal chain (event, server function, SQL, signal writes, DOM
  patches) with time offsets, and "Full timeline", which opens the request's trace.
- **Inspect**: with X-ray on, hovering outlines a node with its component, data path and
  last change; a click pins it and lists its `file:line` and the signals it reads, with
  values. The click does not reach your app.
- **Speed**: the page's render mode and why ("static (auto)" or "ssr (auto)" with the blocking
  read and its `file:line` for a page that declares none), server, paint, hydrate and
  JavaScript, with "See in Speed".

Keys, on any dev page:

| Key        | Does                                                       |
| ---------- | ---------------------------------------------------------- |
| ⌥F (Alt F) | Hides or shows the mini studio in this browser, remembered |
| ⌥X (Alt X) | Turns X-ray on or off                                      |

It follows the page's colour scheme, and it never appears inside `fast studio`'s app
frame, which has the [Live view](#live-view) instead.

### Source tags

To map a node to its source, `fast dev` with Studio on adds two attributes to the HTML your
components render: `data-fast-src="<file>:<line>"` on each element and `data-fast-c`
(the component's id) on the first element of each component instance. Server rendering emits
the same attributes, so hydration adopts them. `fast build` output never has them.

### Open in editor

"Open in editor" runs `$FAST_EDITOR`, or `$EDITOR` when that is unset, as the dev server
sees it. The variable is split on whitespace, with no quoting, into the command and its first
arguments, and `<path>:<line>` is added as one more argument, with no shell in between:

```bash
FAST_EDITOR=zed bun run dev          # zed /app/routes/index.tsx:12
FAST_EDITOR="code -g" bun run dev    # code -g /app/routes/index.tsx:12
```

It opens only regular files inside the app, and a browser request from another origin is
refused. With neither variable set, the button copies `file:line` instead.

## Live view

`fast studio` (see [fast studio](/docs/tooling/studio)) draws its App area around the
framed app:

- **Live tree**: the layouts, the page and each component instance on the current route,
  with the signals it reads and how many times it ran. Selecting one highlights it in the
  app.
- **The app**, in three modes: **X-ray** (hover outline and label), **Boundaries**
  (dashed: rendered on the server only and never ships JavaScript, or hydrated) and **Off**.
  A click or Alt-click selects an element with its `file:line` and component.
- **Inspecting**: name, `file:line`, a summary, what it depends on (each signal with kind
  and value), its data path from server to browser, its last patch, how many DOM nodes it
  binds, and Open in editor.
- **Last 10 seconds**: events on five lanes (input, signals, DOM, server, database), linked
  cause to effect. Click one for its action and trace.

The top bar shows how many app tabs are connected. The full signal graph stays in the
**Signals** view at `/__studio`.

## Views

| View           | Purpose                                                                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Requests**   | Live list of every request the app answered, each with its server waterfall (middleware, load, compile, render, SQL), route, context and response sizes.                                                                                                                                                |
| **Speed**      | Per page render mode and why (for an undeclared page, the [resolved mode](/docs/rendering/static-by-default) and what kept it SSR, with `file:line`), dev server time without compile, and HTML size. Under `render: { default: "ssr" }`, a faster mode with the line to add when one is provably safe. |
| **Playground** | Endpoints read from your routes and `rpc()` exports, called through the real endpoints, every response linked to its trace.                                                                                                                                                                             |
| **Signals**    | Live dependency graph of your `state` / `store` / `compute` / `query` signals, with values, edges and cycle detection.                                                                                                                                                                                  |
| **Database**   | Schema, migrations, seed runner and a SQL runner that refuses writes by default.                                                                                                                                                                                                                        |
| **Flows**      | Each [flow](/docs/server/flows) drawn from its definition with the live runs in each state, run search, a run's timeline, and actions: retry an effect, cancel, send an event, advance the clock. Only in an app with flows.                                                                            |
| **Mail**       | What `devMail.send()` caught under `fast dev`, each message linked to the run that sent it. Only in an app with flows or caught mail.                                                                                                                                                                   |

## Flows

The panel appears when the app has flow files (`flows/**/*.flow.ts`); without them there
is no panel and no endpoint.

**The graph** is drawn from the definition, not from runs: states left to right in the
order the flow declares them, then the built-in `expired` (with `idle`) and `cancelled`.
Each state shows how many live runs sit in it. A move the definition names (an event set
to a state name, `handle: "state"`, a timer) is an arc: forward moves above the boxes,
backward ones below, timers dashed. Where a handler decides with `to()`, only the code
knows the target, so the event is written inside its state as "decided in code", and so
is an effect-only timer (`after 1h: nudge()`). Events accepted in every state are listed
once under "Any state". Click a state to list its runs.

**Runs** are searched by run id (or its start), key (the user id for `per: "user"`), or
any text in the run's data, such as an email. A run's timeline lists, oldest first:

- events, with their input as stored (secrets masked), who sent them (`server`, `page`,
  `timer`, or the actor), and the state change they made, or the errors from `fail()`;
- effects, with their status (queued, retrying, done, failed), tries, args and last error
  (args and the run's data shown with secret fields masked, as event inputs are; search
  never matches on those fields);
- pending timers, with their due time.

**Actions**, each recorded in the run's history with the actor `studio`. Like every
Studio write, they are refused (403) when posted from a page on another origin:

| Action        | Effect                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Cancel run    | Ends the run in `cancelled`: timers cancelled, queued effects still finish. A flow's own `cancelled` state is entered as a step instead |
| Retry         | On a failed effect, or one backing off after an error: runs it now                                                                      |
| Send event    | Any event the run's state accepts, server events included, with JSON input                                                              |
| Advance clock | Moves the run's pending timers and idle time earlier by the duration; the runner fires what is due                                      |

The same reads and actions are in the terminal as [`fast flows`](/docs/tooling/cli-and-compiler#fast-flows),
which also works against a production database.

## Mail

`devMail.send({ to, subject, text?, html? })` from `@fast/core/flow` is a mail catcher
for development. Under `fast dev` each message is kept in `.fast/dev-mail.jsonl` (the
newest few hundred, across restarts) and listed here: subject, recipients, the run and
effect that sent it (a link to the run in Flows), and the body, with HTML shown in a
sandboxed frame that runs no scripts. Outside `fast dev` it throws, so a forgotten
`devMail` fails the effect loudly instead of dropping production mail.

## Why it's awesome

Every request becomes a trace, so Studio answers "what just happened, and why was it
slow" instead of showing lists. A Playground call and the app's own calls land in the same
waterfall. Tracing is switched on only by the dev server, so a built app records nothing
and costs nothing.
