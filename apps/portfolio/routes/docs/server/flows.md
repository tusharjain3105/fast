---
title: "Flows"
---

# Flows

A flow is one activity a person thinks of as one thing (signing in, checking out,
verifying a seller) written as states and the events each state accepts. Its runs
are saved in the database, every event applies once, and the timers and outside
calls it schedules survive a restart. This page covers the engine, the server API
and `login.use()`, which renders a run's real step on a page's first paint, sends its
events (also by plain forms, without JavaScript) and follows it live, plus email links
that are safe to open anywhere, step URLs, screens and focus on step change.

## API

```ts
import { devMail, flow, ignore } from "@fast/core/flow";
import { testFlow } from "@fast/core/testing";

flow(name: string, options: FlowOptions): FlowDefinition;
flow.steps(name: string, options: StepsOptions, list: (EnterFunction | Duration)[]): FlowDefinition;
```

Flow files live under `flows/`, at any depth, named `*.flow.ts` (or `.tsx`, `.js`,
`.jsx`). `fast dev` and `fast start` load them and run the runner. Under `fast dev` an
edit re-imports them, and the first flow file added to an app that started without one
opens the flow store and starts the runner, with no restart.

### Flow options

| Option     | Default          | Meaning                                                                                                                                                                       |
| ---------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initial`  | required         | The state a new run starts in                                                                                                                                                 |
| `states`   | required         | `{ [state]: StateOptions }`                                                                                                                                                   |
| `data`     | none             | A Standard Schema (Zod, Valibot, ArkType...) for the run's data. Defaults apply at start; every patch is checked against it                                                   |
| `effects`  | `{}`             | Outside calls, named once: `{ sendCode: (args, { key, run, attempt }) => ... }`                                                                                               |
| `per`      | `"visitor"`      | Which run a key reaches: `"visitor"`, `"user"`, or a function of your own key, such as `({ orderId }) => orderId`                                                             |
| `userKey`  | none             | With `per: "user"`: the data field holding the user id, so `start({ userId })` keys the run by it                                                                             |
| `from`     | `"server"`       | Who may send the flow's events: `"page"` or `"server"`. Each event can override it                                                                                            |
| `on`       | `{}`             | Events accepted in every state, such as `{ finished: "done" }`                                                                                                                |
| `external` | `[]`             | Events from outside systems (webhooks) that every non-final state must handle or set to `ignore`; checked when the flow is defined                                            |
| `idle`     | none             | A run untouched this long moves to the built-in final state `expired`, which the run and `list()` types include                                                               |
| (none)     |                  | Every flow also has a built-in final state `cancelled`, where Studio and `fast flows cancel` end a run. A flow that declares its own `cancelled` state keeps it, final or not |
| `retain`   | `"30d"`          | How long an ended run keeps its history before only a stub is left. Also how long a retired version's code is kept                                                            |
| `secret`   | `[]`             | Extra input field names masked in history, besides `password`, `code`, `otp` and `token`                                                                                      |
| `migrate`  | `{}`             | `{ oldState: "newState" }`: where runs in a removed state go on upgrade                                                                                                       |
| `pin`      | `true`           | `false` runs every run on the latest code instead of the version it started on                                                                                                |
| `view`     | none             | `({ data, state }) => value`: what a page sees of the run, as `run.view`. Nothing else of `data` reaches the browser. Without it `view` is `null`                             |
| `access`   | none             | `({ data, session }) => boolean`: whether a page may open a run by a key it passes, or by `{ id }`. Without it a page can open only the visitor's or the user's own run       |
| `urls`     | `false`          | `true` gives each state a path under the page (`/login/otp`); see Step URLs below                                                                                             |
| `page`     | the sending page | Where a link lands, such as `"/login"`. Without it, the page the event that made the link came from                                                                           |

### State options

| Option     | Meaning                                                                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `on`       | `{ [event]: "target" \| ignore \| EventOptions }`                                                                                                                                                                                                            |
| `enter`    | Runs on every entry into the state, after the handler, before the step is saved. Queue effects here                                                                                                                                                          |
| `after`    | `{ "10m": "target" }` moves on by itself; `{ "48h": { effect: "escalate" } }` calls an effect with the run's data and stays. Leaving the state cancels both                                                                                                  |
| `final`    | The run ends here; its timers are cancelled                                                                                                                                                                                                                  |
| `redirect` | On a final state: where the page goes when the run reaches it, with JavaScript and through a plain form's 303. Not when a page opens on that state                                                                                                           |
| `title`    | The page's document title (through the layouts' `titleTemplate`) while the run is in this state, and what is announced when the page moves to it. A state without one keeps the page's title                                                                 |
| `screen`   | The component `run.Screen` renders for this state, given `{ run }`. Import it from another file: the flow file never reaches the browser, and the client build imports the screen where the flow file did. A screen defined in the flow file fails the build |

### Event options

| Option      | Meaning                                                                                                                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handle`    | `async ({ input, data, to, fail, ignore, effect, db, start, link, key, run, actor, request, session }) => to(state, patch) \| fail(errors, patch) \| ignore()`, or a state name, or `ignore` |
| `input`     | A Standard Schema; invalid input returns `reason: "invalid"` with `issues` and saves nothing                                                                                                 |
| `from`      | `"page"` or `"server"`, overriding the flow's                                                                                                                                                |
| `cooldown`  | `"30s"`: the same event is refused for this long after it last applied                                                                                                                       |
| `secret`    | Extra input field names masked in history for this event                                                                                                                                     |
| `rateLimit` | `{ window, max }`, stored; enforced once rate limits land                                                                                                                                    |

### Server API

```ts
login.start(input?, { key?, actor? }): Promise<RunSnapshot>;          // returns the live run when the key has one
login.send(ref, event, input?, { eventId?, actor?, sender?, request?, session? }): Promise<SendResult>;
login.get(ref): Promise<RunDetails | ErasedRun | null>;                // state, data, version, timers, effects, history
login.list({ state?, live?, version?, order?, limit?, offset? }): Promise<RunSnapshot[]>;
login.erase(ref): Promise<ErasedRun[]>;

// ref: a per key ({ visitor }, { user }, or what the per function reads) or { id: "run_..." }
interface SendResult {
  applied: boolean;
  state: string;
  runId: string | null;
  reason?: "missing" | "ended" | "not-allowed" | "server-only" | "cooldown" | "invalid" | "ignored" | "conflict";
  errors?: Record<string, string>;   // from fail()
  duplicate?: true;                  // a replay: this event id was already applied
  issues?: string[];                 // from the input schema
}
```

### On a page: use()

```ts
// routes/login.tsx
import { login } from "../flows/login.flow";

const run = login.use(); // per: "visitor" or "user": this visitor's run
const order = checkout.use({ orderId }); // a key, or { id: "run_..." }: access() must allow it

interface FlowHandle {
  state: State | "expired" | "cancelled";
  view: ReturnType<typeof view> | null;
  errors: { [field]?: string }; // keys from the page events' input schemas
  rev: number; // counts the run's steps; live updates are ordered by it
  id: string | null; // always null for a visitor's run; null before the first event
  cooldowns: Record<string, number>; // event -> when it is allowed again, epoch ms
  timers: { to: string; dueAt: number }[]; // the state's pending timers, soonest first
  now: number; // the server's clock at the last read
  events: string[]; // the events the current state offers the page

  event(name): string; // the URL to post it to: <form action={run.event("submit")}>
  send(name, input?): Promise<{ applied: boolean; state; errors }>;
  can(name): boolean; // offered now, and not cooling down
  pending: boolean; // from a send until its answer
  isPending(name): boolean; // a send of that event is on its way, resends included
  slow: boolean; // the answer has taken 8 s
  error: "offline" | "unauthorized" | "refused" | "server-error" | null; // also after a refused post without JavaScript
  retry(): void; // sends what went offline again, same event id
  notice: string | null; // "This step was already completed" after a stale tab's event, with or without JavaScript
  cooldown(name): number; // whole seconds until name may be sent again
  timeLeft: number | null; // whole seconds until the state's next timer
  Screen: Component; // <run.Screen />: the current state's screen
}
```

`send`, `event` and `isPending` accept only events marked `from: "page"` (on the event or the
flow), with the input typed from the event's schema.

Read fields through the handle: `run.state` in JSX updates when the run moves, but
`const { state } = run` copies the value once and never updates.

`use()` runs while the page renders on the server and reads the run there, so the
first paint is the real step: no loading state, no first step flashing on refresh.

| Situation                                                               | `run.state`                                                                                                                                                                                                  | Row created?                        |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| No run yet                                                              | `initial`, its view from the data's defaults                                                                                                                                                                 | No: the first event creates the run |
| A run in progress                                                       | Its current state                                                                                                                                                                                            |                                     |
| The run ended                                                           | Its final state, until retention removes it; then `initial`. The final state offers the initial state's events, so the person can start again: sending one begins a new run (a visitor's cookie is replaced) |                                     |
| Idle too long                                                           | `expired` (saved as the next event would)                                                                                                                                                                    |                                     |
| `per: "user"` with nobody signed in                                     | `initial`; the first event answers 401 until they sign in                                                                                                                                                    | No                                  |
| A key or `{ id }` the page passed, with no run or refused by `access()` | The page answers 404                                                                                                                                                                                         | No                                  |

Which run: `per: "visitor"` reads the HttpOnly cookie `fast-flow-<name>`, which holds
the run id; `per: "user"` reads `Fast.server.user.id`, set by your root middleware with
the session; a per function needs the key passed, as does any run outside those two.
A run id alone grants nothing: `use({ id })` is `access()`'s call too.

The page's hydration state carries `{ state, view, errors, rev, started, id, cooldowns, timers, now, events }`
(`started`: when the run began, epoch ms, 0 with none),
and the browser's copy of the flow module is a handle that reads it, never the flow's
handlers or data. A visitor's run id is only ever in its HttpOnly cookie: `id` is null
in the page and in every event answer. A page that imports a `.flow` file navigates by server partial
(as `navigation = "server"` does), so a client navigation brings the run with the
HTML. A page reaching a flow only through a layout or a component it imports needs
`export const navigation = "server"` itself: `fast dev` warns once for such a page,
naming it and that line, and a client navigation to it without the line fails with
the same advice.

`view()` and `access()` answer synchronously when a page calls `use()`: a render
cannot wait. `use()` writes no cookie and creates no run.

### Sending events from a page

```tsx
<form action={run.event("submit")}>           {/* with JavaScript, the handle sends it */}
  <input name="identifier" />
  <p>{run.errors.identifier}</p>
  <button disabled={run.isPending("submit")}>Continue</button>
</form>
<button onClick={() => run.send("resend")} disabled={!run.can("resend")}>
  Resend {run.cooldown("resend") > 0 ? `in ${run.cooldown("resend")}s` : ""}
</button>
```

Each send posts `{ eventId, state, input }` as JSON to `POST /_fast/flow/<name>/<event>`.
The handle makes one event id per action and reuses it on every resend, so the server
applies it once. Only nodes that read a changed field re-render.

| What the network does                                                | What the handle does                                                                                                                                                                   |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slow answer                                                          | `pending` and `isPending(name)` at once; `slow` once one request has waited 8 s; the state waits for the server                                                                        |
| Fails (offline, a 5xx, or no whole answer within 15 s)               | Resends the same event id after 1 s, 2 s and 4 s, then `error: "offline"` with `pending`, `isPending(name)` and `slow` false; `retry()` or the browser's `online` event sends it again |
| The step fails the same way every time (a 500 marked `retry: false`) | Sent once, never resent: `error: "server-error"`, `pending` false; in `fast dev` the error overlay names the flow, state, event and message                                            |
| Two sends in a row                                                   | Queued per run, in order; the same event and input while one is on its way is one send                                                                                                 |
| The run moved on elsewhere                                           | 409: the current state and view, and `notice`                                                                                                                                          |
| Countdowns                                                           | From the server's due times and its clock, so a slow answer does not skew them                                                                                                         |

The endpoint checks, in order: CSRF for a form body (JSON needs no token), then the
middleware chain of the flow's file (the root chain for `flows/`), then that the event
is `from: "page"`, then `access()` for a run the page opened by key, then the input
against the event's schema (422 problem+json with each issue's path). An unknown flow,
an unknown or server-only event, and a run the page may not open all get the same 404,
so no name can be probed. It answers `{ applied, state, view, errors, rev, ... }`, 409
when the state the page showed is not the run's, or 429 during a cooldown.

A step that throws answers 500 problem+json. When a resend would fail the same way, the
body carries `retry: false` and the handle does not resend it:

| What threw                                                                                                                                                        | Final (`retry: false`)?                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A `FlowError`: a `to()` or `fail()` patch that breaks the `data` schema (`FLOW_DATA`), a handler that returns no decision or names no state, an undeclared effect | Always                                                                                                                                                                     |
| A busy or locked database (`SQLITE_BUSY`, `SQLITE_LOCKED`)                                                                                                        | Never: resent                                                                                                                                                              |
| Any other error the app threw                                                                                                                                     | In `fast dev` (errors not hidden), so the stack shows at once; resent in production, where it is most often an outside service's blip and the event id makes a resend safe |

In `fast dev` the body also has the error's `detail`, `code`, `flow`, `state` and
`event`, and the terminal names the state; with hidden errors (production) it has only
`retry: false` and the `requestId`. Event ids
are 22 to 64 letters, digits, `-` or `_`; the handle makes random ones.

The first event of a visitor's run sets its cookie: HttpOnly, SameSite=Lax, kept for
the flow's `retain`. In production, or over https, it is `__Host-fast-flow-<name>` and
Secure, so a sibling subdomain cannot plant one; in development over http it is
`fast-flow-<name>`, as the CSRF cookie is. A resend of that first event whose answer
was lost finds the same run and gets the cookie again, but only while the run is still
at the step that event made.

A run keyed by a per function cannot be started from a page: its first event is
server-only (`start()` or `send()` by key), and the page reaches it by `use({ key })`
or `use({ id })` through `access()`. An event for one without its run answers the
same 404.

JSON events need no CSRF token, so each request without a
cookie can start a visitor's run; `rateLimit` (PRD-146) will cap that, and retention
removes the runs left behind. The endpoint exists only in an app with flows.

### Without JavaScript

A form whose action is `run.event(name)` works before the page's JavaScript loads, or
with none at all. The server render rewrites it: `method="post"`, and four hidden
fields first in the form:

| Field     | What it holds                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| `_event`  | An event id made for this form in this render, so the same form sent twice (a double submit, the back button) applies once |
| `_state`  | The state the page showed, so a stale form gets the stale-tab answer                                                       |
| `_csrf`   | The CSRF token (`csrfToken()`), whose cookie the render sets                                                               |
| `_return` | The page's path and query, to come back to                                                                                 |

```tsx
<form action={run.event("submit")}>
  {" "}
  {/* rendered as <form action="/_fast/flow/login/submit" method="post"> plus the fields */}
  <input name="identifier" />
  <p>{run.errors.identifier}</p>
  <button>Continue</button>
</form>
```

A post the browser makes itself, a form body on a document request (`Sec-Fetch-Dest:
document`, or, from a browser that sends no `Sec-Fetch-Dest`, an `Accept` naming
`text/html`), answers `303 See Other` to its `_return` path whatever happened: applied,
input errors, a stale tab, a refusal (an unknown event, 401, 404) or a server error. A
post failing the CSRF check answers 303 to `/`, with nothing of its form read and no
cookie written. A JSON body, or a form body from curl or a server's `fetch()` (no
`Sec-Fetch-Dest`, no `text/html` in `Accept`), keeps the answers above, so the
handle's sends are unchanged. The page then renders the run's new step, with no client
code needed; a refresh reloads it rather than posting again. The first event of a
visitor's run sets the run cookie on that 303. Before any run exists, input failing the
event's schema creates nothing; a handler's `fail()` creates the run, as with JavaScript.

`_return` must be a path on this origin: anything else (`//host`, `https://...`, a
backslash, a control character, a relative path, or a path whose dot segments
normalise to `//host`, such as `/..//host`) answers with `/`, so the endpoint
is no open redirect. The fragment is dropped.

What the person must see after the redirect travels in a one-time cookie,
`fast-flow-msg-<name>` (`__Host-` and Secure in production or over https, as the run
cookie): HttpOnly, SameSite=Lax, Path=/, Max-Age 60 seconds. It holds the field errors,
the stale-tab notice or the refusal (`"unauthorized"`, `"refused"` or `"server-error"`), and the state
the errors were for; never the run's data or a run id. Fast never puts the values typed
in it, but an error message is copied as written: a schema message that quotes the
submitted value ("`hunter2` is too short") lands in the cookie too, so write input
messages that do not echo what was typed. A flow name the app does not have gets no
cookie. The next
server render of that flow's `use()` reads it into `run.errors`, `run.notice` and
`run.error`, and clears it, so a reload shows the page clean. Errors for a step the run
has left since are dropped. The values typed are not refilled. The cookie is capped at
2 KB encoded: errors that do not fit are left out, field by field, and a cookie that is
malformed or too large is ignored (and cleared). Anyone who can set cookies for your
site can make it show an error message; it carries no other power.

With JavaScript loaded, the same forms are sent by the handle as before, and it
ignores the hidden fields. The rewrite happens only in a render that called `use()`,
and only to forms whose action is that flow's event: other forms, and pages without a
flow, are left as written. A form for a keyed run keeps its `?run=` action.

### Live updates

Every open page of a run follows it: an event from another tab or device, a timer, a
`send()` from server code, an operator action. The handle opens one stream,
`GET /_fast/flow/<name>` over Server-Sent Events, and each change pushes
`{ state, view, rev, started, id, cooldowns, timers, now, events }`. Pushes carry no
`errors`: field errors belong to the answer of the tab that sent the event, and stay
until the step changes. Only nodes reading a changed field update.

| What happens                                                          | What the handle does                                                                                                                                                 |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A push newer than what the page shows                                 | Adopts it. Newer means a later run, or the same run with a higher `rev`                                                                                              |
| An older or equal push, or an answer older than a push already shown  | Ignored                                                                                                                                                              |
| The stream drops                                                      | The browser reconnects, or the handle dials again after 1 s, 2 s, 5 s, 10 s, then every 30 s; the first message of every connection is the run now, so it catches up |
| A visitor with no run yet, or a signed-out user                       | The stream ends at once; it opens when an answer names a run, or when the tab is shown again                                                                         |
| A new run replaces the visitor's ended one (another tab started over) | The old run's streams reconnect and follow the new run                                                                                                               |

Subscribing is checked as an event is: a visitor's run through its cookie, a user's
through the session, a keyed run through `?run=<id>` and `access()`. The check runs
again, through the app's middleware, before every push: once `access()` refuses or the
session has ended, the stream ends with nothing sent and the reconnect gets the 404.
Your middleware therefore runs before every push, not once per stream: keep side effects
(counters, logs, writes) out of it, or skip them for `GET /_fast/flow/<name>`. A change
that makes `access()` refuse closes the stream without sending that change. A re-check
taking over 5 s closes the stream too. An
unknown flow or a refused run gets the endpoint's 404. A visitor's run is never opened
by id, whatever `access()` says: its id grants nothing and never appears in a URL.
`use(key)` on a visitor flow renders only the run the visitor's cookie names, without
its id, and its events and stream go through that cookie; any other run is 404. A
page that does not call `use()` opens no stream and loads no code for it.

A known flow answers `idle` where an unknown one answers 404, so the stream tells which
flow names exist. They are no secret: the client bundle of every page using a flow names it.

One process fans changes out in memory. Behind a load balancer, give every process the
same pub/sub in `fast.config.ts`, an `@fast/cache` instance on Redis:

```ts
import { createCache, RedisAdapter } from "@fast/cache";

export default defineConfig({
  flows: { pubsub: createCache({ adapter: new RedisAdapter({ url: process.env.REDIS_URL }) }) },
});
```

Each change is published as the run's id on the channel `fast:flow-live`, never its
data; each process reads the run from the shared store and pushes to its own pages.

### Email links: link()

```ts
otp: {
  enter: ({ data, effect, link }) =>
    effect("sendCode", {
      accountId: data.accountId!,
      link: link("linkVerified", { expires: "15m", otherDevice: "continue-here" }),
    }),
  on: {
    verify: { input: z.object({ code: z.string() }), handle: checkCode },
    linkVerified: { from: "server", handle: "done" },   // what the link applies
  },
},
```

`link(event, { expires?, otherDevice })`, in `enter` or a handler, returns an absolute
URL, `https://your.site/_fast/link/<token>`. The token is 32 random characters (about
190 bits); only its SHA-256 is stored, in the flow store's database, with the run, the
event, the expiry (15 minutes by default), the page and the asking device. The URL holds
no run id, user id or event id. The row is saved with the step that made it, so a step
that rolls back leaves no link.

**Set `server.origin` in production.** The link is built on `server.origin` from
`fast.config.ts`. A request's Host header is whatever the sender wrote, so a link built
on it could point an email at another site with a live token in it. Under `fast start`
(or `NODE_ENV=production`) `link()` throws `FLOW_LINK` without `server.origin`; `fast dev`
falls back to the request's origin and warns once. `link()` in a step no request caused (a
timer, a server `start()`) needs `server.origin` everywhere.

The event must be server-only (not `from: "page"`): a page could otherwise send it
without the link. `link()` throws `FLOW_LINK` for a page event, an unknown event, or no
`otherDevice`.

| Opened                                                                           | What happens                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any GET                                                                          | A page with one button that posts; nothing is applied. Mail scanners (Outlook Safe Links, Gmail's preview) open links before people do and use nothing up                                                                                                                                            |
| Same browser (its run cookie, its signed-in user, or `access()` for a keyed run) | The button applies the event and lands where typing the code would: a final state's `redirect`, else the flow's page                                                                                                                                                                                 |
| Another device, `continue-here`                                                  | The button applies the event in this browser's request and session, so a sign-in the step does signs in this device. A visitor flow gives this device the run in its cookie. The device that started is never signed in by the click                                                                 |
| Another device, `code`                                                           | Nothing is applied; the page shows 6 digits, valid until the link expires. Typed in the starting device's own code field (any page event of the current step with a 6-digit `code` input), they apply the link's event there instead of that event. Five wrong codes use the link up                 |
| Another device, `approve`                                                        | The page shows the asking device (browser and system from its User-Agent) and time, and "Yes, it was me" / "No, secure my account". Each posts the link's event with input `{ approved: true }` or `{ approved: false }`, so the handler branches. Opened in the starting browser, it applies as Yes |
| Again                                                                            | The link is claimed before its event is sent, so of two clicks, even at the same moment, one applies and the other gets "You already used this link" with the first answer, and no cookie                                                                                                            |
| A crash between the claim and the step                                           | The link is used up without applying: a process that dies there, or a step that throws, leaves "This link no longer works", and the person asks for a new link                                                                                                                                       |
| Expired, used up, unknown                                                        | A page that says so (410), offering to start again on this device. Never a bare 404                                                                                                                                                                                                                  |

**The starting tab after continue-here.** When another device continues a visitor's
run, that device's cookie names the run with a secret of its own. The starting device's
cookie (the run id alone) then shows the flow's first step with `run.notice` "Finished
on another device", and the initial step's events, so the person can start again
there. Its open tabs get this as a live push; a reload shows the same. It is never
shown the run's final step or redirect, so a sign-in that finished on a phone never
looks signed in on the laptop. This is for `per: "visitor"` flows only: a per-user or keyed
run belongs to an account, not a device, so another device continuing it applies the
event and every open page simply follows the run.

**What the flow's view can add.** `view()` returning `identifier` (such as the email)
shows it on the expired page; returning `place` shows it on the approve page. Fast looks
up no location: give a place only from your own lookup.

**Your own page.** Fast's pages are plain and accessible. Replace them all with
`routes/_flow-link.tsx`, rendered on the server alone (no hydration), given:

```ts
interface FlowLinkPageProps {
  kind: "confirm" | "used" | "expired" | "code" | "approve";
  title: string; // the heading
  message: string; // one sentence
  action: string; // confirm, approve: where the form posts; used, expired: the flow's page
  csrf: { name: string; value: string } | null; // a hidden field for the posting form
  device: string | null; // approve: "Chrome on macOS"
  time: number | null; // approve: when the run asked, epoch ms
  place: string | null; // approve: view().place
  code: string | null; // code: the 6 digits
  identifier: string | null; // view().identifier
}
```

The form posts with `method="post"` to `action` and carries the `csrf` field; an approve
form sends `approved=yes` or `approved=no` from its buttons. Links answer with
`Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`.
Used and expired links are deleted a day after, and with the run's retention or erasure.

### Step URLs, screens and focus

```ts
export const login = flow("login", {
  urls: true,
  states: {
    identify: { title: "Sign in", screen: IdentifyStep, on: { ... } },
    otp: { title: "Enter your code", screen: CodeStep, on: { ... } },
    done: { final: true, redirect: "/app" },
  },
});

// routes/login.tsx
export default function Login() {
  const run = login.use();
  return <main><run.Screen /></main>;   // or a <Switch on={run.state}> as before
}
```

| Opt-in                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `urls: true`              | Each state has a path under the page: `/login/identify`, `/login/otp`. The paths are read from the flow file, without running it, for pages that import it by a relative path; write the flow's `states` as an object literal in `flow(...)` (no spread, no variable), or `fast dev` and `fast build` warn, naming the file, and the page gets no step paths. `fast dev` re-reads them when a flow file changes. Any other path under the page is the ordinary 404, and a route file at a step's path fails `fast build` (`fast dev` warns). The bare page and any other step's path answer 302 to the current step's (the query kept). A step change in the browser adds a history entry for the new path. Back or Forward onto another step's path shows the current step and fixes the URL: the server decides the step, so Back does not undo one; give the state a `back` event for that |
| `screen` and `run.Screen` | Renders the current state's screen, given `{ run }`, without a `Switch`; a state without one renders nothing. A `Switch` keeps working                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `redirect`                | See State options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `title`                   | See State options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

**Focus and announcement (U15).** When the page moves to a new step, the new step's
first heading takes focus (with `tabindex="-1"` if it had none) and the step is
announced through a polite live region: the state's `title`, else the heading's text.
Not on first render. A scroll to the heading is smooth unless the visitor prefers
reduced motion. This happens in the `<Switch>` (or `run.Screen`) that swaps the step
in; a branch without a heading leaves it to the one that has.

`send` never throws for a refused event. It throws for developer errors: a handler
that returns nothing (`FLOW_HANDLER`), data that breaks the schema (`FLOW_DATA`), an
undeclared effect or non-JSON args (`FLOW_EFFECT`), a bad key (`FLOW_KEY`).

### devMail

```ts
devMail.send({ to: string | string[], subject: string, text?: string, html?: string }): Promise<{ id: string }>;
```

Under `fast dev` the message is caught, kept in `.fast/dev-mail.jsonl` and shown in
Studio's Mail panel with the run and effect that sent it. Anywhere else it throws, so it
never stands in for a real provider by accident. Give `text`, `html` or both.

### Operating on runs

Studio's Flows panel and the `fast flows` commands share these engine calls, each
recorded in the run's history with its actor (`studio`, `cli`):

| Action                     | History entry    | What it does                                                                                                                                                      |
| -------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cancel                     | `$cancel`        | Ends a live run in `cancelled`, cancels its timers, leaves queued effects to finish. A flow's own `cancelled` state is entered as a step instead, its `enter` run |
| Retry an effect            | `$retry`         | Queues a failed effect, or one backing off after an error, to run now with its tries reset                                                                        |
| Send                       | the event's name | A server event, as server code would send it                                                                                                                      |
| Advance (development only) | `$advance`       | Moves the run's pending timers and idle time earlier, so the runner fires what is now due. Refused under `NODE_ENV=production`                                    |

### testFlow

```ts
testFlow(flow, { key?, data?, effects?: "record" | "run", now?, flows? }): TestFlow;

t.send(event, input?, options?)   // the send result
t.start(input?)
t.advance("15m")                  // fires due timers and effects in order on the fake clock
t.state; t.data; t.run.id; t.history; t.timers; t.now
t.effects.names(); t.effects.calls(); t.effects.run("refund")
t.server                          // start, send, get, list, erase on the same store and clock
t.database                        // the in-memory database, for db.write() assertions
```

### Configuration

```ts
// fast.config.ts
export default defineConfig({
  flows: false, // no flow files loaded, no runner
  // flows: { pin: false } // runs always step on the latest code
  // flows: { pubsub }      // live updates shared between processes (Live updates above)
});
```

## Why

**One activity is several requests, branches and follow-ups.** A sign-in is a lookup,
a password or a code, a lockout and a "new device" email. Built by hand it is a
session flag, a failure counter, an OTP table with an expiry and a job queue, and
each piece gets the edge cases wrong on its own: a double click sends two codes, a
refresh lands on the first step, a follow-up email goes out after the user already
finished. A flow puts the whole activity in one definition, and the engine owns the
parts that are hard to get right.

**The database is the truth.** A run is a row; nothing about it lives only in
memory. Kill the process at any line and the run carries on correctly at the next
start. A step on file SQLite costs well under a millisecond (about 0.08 ms measured),
so storing every step is not the expensive part of a request.

**What the engine guarantees:**

| Guarantee                                 | Meaning                                                                                                                                                                                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Events apply once                         | An event id changes a run at most once. A retry gets the first result back with `duplicate: true`: on the run it applied to, or, when sent by key, on the key's most recently ended run that recorded it, even if a new run for the key is live by then. A retry by `{ id }` checks that run only |
| Steps are atomic                          | The state, the data patch, the event record, the timers started and cancelled, the effects queued and the `db.write()` callbacks are saved in one transaction                                                                                                                                     |
| Order                                     | Events on one run apply one at a time. A stale event (sent from a state the run has left) is refused with the current state                                                                                                                                                                       |
| Effects run at least once, keyed for once | An effect runs after its step is saved and is retried until it succeeds or gives up. Its `key` is stable across retries, so a provider that honours idempotency keys delivers once                                                                                                                |
| Timers fire                               | At or after their due time, including after downtime: overdue timers fire on the next start                                                                                                                                                                                                       |

The one thing no framework can promise is an outside call that happens exactly once.
The key is what lets the email, SMS or payment provider drop the duplicate.

**Handlers run outside the transaction.** A slow lookup never holds SQLite's single
writer. The step's transaction then checks the run's revision; if another event won
the race, the handler runs once more against the reloaded run. That is why outside
calls belong in effects, not in handlers: a handler may run twice, an effect is
queued once.

**Effects are named, not inline.** The function lives on the flow and the row stores
its name and JSON args, so a restart can still run it. Nothing is replayed.

**Runs are pinned to the code they started with.** A seller who started verification
three weeks ago finishes on that version's rules. `fast build` (or `fast start` for an
unbuilt app) bundles each flow file; the bundle's hash is the version and its code is
stored in the database, so any machine can run an old run.

## How to use

Write the states, then the events each one accepts. Return `to(state, patch)` to
move on, `fail(errors, patch)` to stay with field errors, or `ignore()` to drop the
event. The page reads `fail()`'s errors as `run.errors.<field>`, so their keys are typed
from the event's input fields (any key for an event without an input schema), and `fast
dev` warns once about a key that is not one. Both patches are typed as a partial of the
flow's `data` output, and are checked against its schema when the step applies:

```ts
// flows/login.flow.ts, simplified: tries are counted in the run, so going back or a new
// cookie resets them. The sign-in example below counts them per address instead.
export const login = flow("login", {
  data: z.object({ accountId: z.string().optional(), attempts: z.number().default(0) }),
  from: "page",
  idle: "30m",
  initial: "identify",
  effects: {
    sendCode: ({ accountId }: { accountId: string }, { key }) =>
      sms.sendOtp(accountId, { idempotencyKey: key }),
  },
  states: {
    identify: {
      on: {
        submit: {
          input: z.object({ identifier: z.string().min(3) }),
          async handle({ input, to, fail }) {
            const account = await findAccount(input.identifier);
            if (!account) return fail({ identifier: "No account with that email" });
            return to("otp", { accountId: account.id, attempts: 0 });
          },
        },
      },
    },
    otp: {
      enter: ({ data, effect }) => effect("sendCode", { accountId: data.accountId! }),
      after: { "10m": "identify" },
      on: {
        verify: {
          input: z.object({ code: z.string().regex(/^\d{6}$/) }),
          async handle({ input, data, to, fail }) {
            if (await checkOtp(data.accountId!, input.code)) return to("done");
            const attempts = data.attempts + 1;
            if (attempts >= 5) return to("locked", { attempts });
            return fail({ code: "That code is not right" }, { attempts });
          },
        },
        resend: { cooldown: "30s", handle: "otp" },
      },
    },
    locked: { after: { "15m": "identify" } },
    done: { final: true },
  },
});
```

### Which run a key reaches

| `per`       | Key                                                             | Typical use                                         |
| ----------- | --------------------------------------------------------------- | --------------------------------------------------- |
| `"visitor"` | `{ visitor: id }`                                               | One run per browser (the page part sets the cookie) |
| `"user"`    | `{ user: id }`, or `start({ userId })` with `userKey: "userId"` | One run per signed-in user                          |
| a function  | what it returns from your key, such as `{ orderId }`            | One run per order, tenant or document               |

One live run per flow and key. `start()` for a key with a live run returns that run.
A run is created by `start()` or by its first event, never by a read. Every run also
has an opaque id, `run_` plus 22 random characters; every server call accepts
`{ id }` in place of the key, and `run.id` is passed to handlers, enter hooks and
effects.

### Effects

Name each outside call once in `effects` and queue it with `effect(name, args)` from
a handler or an `enter` hook. Args must be JSON; a `Date`, a `Map`, a function or a
cycle throws `FLOW_EFFECT` at queue time, naming the field. Effects run after the step
is saved, with:

- `key`: `run:<runId>:<step>:<name>`, the same on every retry. The same effect queued
  twice in one step gets `:2`, `:3`.
- `attempt`: 1 on the first try.

A failed effect is retried 1 s later, doubling up to 1 h between tries, and is marked
`failed` once its next try would land more than 24 h after its first. These limits are
fixed in this version. A failed effect never blocks the run; it shows in `get()` with
its `lastError`, in Studio's Flows panel and under "Failing effects" in `fast flows`,
and `fast flows retry <run-id> <effect>` (or Retry in Studio) runs it again.

In development, send mail from an effect through `devMail` and read it in Studio rather
than wiring a provider first:

```ts
effects: {
  sendCode: ({ email, code }: { email: string; code: string }) =>
    devMail.send({ to: email, subject: "Your sign-in code", text: `Your code is ${code}` }),
},
```

Swap it for the provider's call before deploying: `devMail.send()` throws outside
`fast dev`, and the effect then fails with that reason rather than dropping the mail.

### App writes that commit with the step

`db.write((tx) => ...)` runs a synchronous function inside the step's transaction, on
the flow store's database. When the app's `db/index.ts` exports a `createDb()`
instance, flows live in that database, so reserving stock and moving the order to
`paying` commit together or not at all. A returned Promise throws: `bun:sqlite`
transactions cannot await.

### Outside systems and late events

Mark webhook events `external` and handle or `ignore` them in every state. A payment
that lands after the order was cancelled then has somewhere to go:

```ts
export const csrf = false; // the provider signs the request instead

export const POST = route({}, async ({ request }) => {
  const evt = await payments.verify(request);
  const result = await order.send(
    { orderId: evt.orderId },
    "paid",
    { paymentId: evt.paymentId },
    {
      eventId: evt.id, // the provider's id: its retries apply once
    },
  );
  // 200 either way, or the provider retries; result.duplicate marks one of its resends
  return Response.json({ applied: result.applied, duplicate: result.duplicate === true });
});
```

A repeat of an event id returns the stored result of the first one with
`duplicate: true`, so a provider's third delivery answers `applied: true` as the first
did, and the handler can still tell it was a resend. Nothing is applied twice, also
when the run that event ended has since been replaced by a new run for the same key.

### Starting another flow

`start(otherFlow, input)` inside a handler or `enter` creates the other run in the
same commit, and is a no-op when that key already has a live run. Login starting
onboarding for a new user is one line.

### Timers and the runner

The runner lives inside `fast dev` and `fast start`; there is no worker to deploy.
It claims due timers and queued effects with a 30 s lease, so several processes can
share one database, wakes in-process for the next due row and polls every 5 s as a
safety net. On shutdown it finishes the work it started and releases the rest. A fired
timer is recorded in history as `$timer`; idle expiry as `$idle`.

To see a timer fire without waiting, advance the run's clock in development: Advance in
Studio, or `fast flows advance <run-id> 10m`. It moves that run's pending timers (and
idle time) earlier; nothing else's.

### Seeing and fixing runs

Studio's Flows panel (under `fast dev`) draws each flow from its definition, with the
live runs in each state, and opens any run's timeline: events with masked inputs, the
states they moved between, effects with their tries and last error, and pending timers.
From the terminal, against the app's store or any copy of a production database:

```bash
fast flows                                  # flows, live runs per state, failing effects
fast flows show run_7Kc2...                 # one run's timeline
fast flows retry run_7Kc2... sendCode       # run a failed effect again
fast flows cancel run_7Kc2...               # end it in cancelled
fast flows send run_7Kc2... paid '{"paymentId":"pi_1"}'
fast flows --db /backups/prod.db --json     # a stopped app's database, as data
```

With `--db`, `send` and `cancel` run the flow code stored in that database for the
run's version, as the app that wrote it would. See [CLI](/docs/tooling/cli-and-compiler#fast-flows) and [Studio](/docs/studio/overview#flows).

### Changing a flow after deploy

New runs use the latest version. Events, timers and effects of an existing run use the
version it started on. To move runs forward on purpose:

```bash
fast flows upgrade seller --map documents:identity
```

`migrate: { documents: "identity" }` in the flow is the same map kept in code. A run
whose data fails the new schema is listed and left where it is. A start whose latest
definition drops a state that live page-facing runs occupy refuses to start until
`migrate` maps it. `fast dev` never pins: an edit applies to existing runs at once.
`pin: false` on a flow, or `flows: { pin: false }` in config, turns pinning off.

### History, retention, masking and erasure

- **Masking.** Input fields named `password`, `code`, `otp` or `token`, in any case and
  at any depth, plus the names in the flow's or the event's `secret`, are stored as
  `"[masked]"`. The handler receives the real input. The stored result of an event
  holds its state and errors, never its input, so a repeat answer leaks nothing.
  Names match exactly (apart from case): `newPassword` or `pin` are not masked unless
  listed, as in `secret: ["newPassword", "pin"]`. Data and effect args are stored as
  given, not masked at rest (an effect needs its real args); Studio and `fast flows`
  mask the same field names when they display them, and their search never matches on
  them. Keep secrets out of data where you can.
- **Retention.** Once an hour the runner turns runs that ended more than `retain` ago
  into a stub: events, timers, effects and data are deleted, and `get({ id })` returns
  `{ erased: true, id, flow, erasedAt }`. Live runs keep their history however old, and
  an ended run with an effect still queued or retrying is kept until the effect is done
  or failed.
- **Erasure.** `erase(key)` does the same at once for every run the key has had;
  `erase({ id })` for one run.

### Testing

`testFlow` runs the real engine and runner on an in-memory SQLite store with a fake
clock. Effects are recorded, not called, unless you pass `effects: "run"`; run a
recorded one on demand with `t.effects.run(name)`. With `data`, the run is started
with it before the first event, as server code would; without it, the first event
creates the run, as a page would. Nothing global changes and nothing is written to
disk.

### The off switch

A flow is opt-in. An app with no flow files creates no tables, starts no runner and
never loads the engine from the request path (it lives in `@fast/core/flow`, which
`@fast/core` and `@fast/core/server` do not import). `flows: false` in
`fast.config.ts` turns flows off even when flow files exist.

### Limits

- SQLite only: the app's database, or `.fast/flows.db` when the app has none.
- No parallel states and no sub-flows that wait for a child's result. `start()` and
  `send()` between flows cover login and onboarding.
- No serverless deploys: timers need a process that stays up (`fast start`).
- A form with a file input or
  `enctype="multipart/form-data"` is not sent by the handle: it posts natively, and
  gets the 303 answer.
- A form's hidden fields are added by the server render only: a form the browser
  builds after a step change (a `<Switch>` branch the handle swaps in) has none, and
  is sent by the handle.
- `rateLimit` is stored but not enforced until rate limits land.
- `urls: true` needs the page rendered per request (`ssr`, or a `ppr` hole), as every
  flow page is.
- A page renders a flow per request. Every `use()` counts as a read of the request,
  whatever the `per` mode and whatever `access()` reads, so a static or ISR page that
  calls it is rendered per request and never cached (`X-Fast-Cache: BYPASS`, with a warning in
  `fast dev`); on a mostly static page, put the flow in a `<Dynamic>` hole of a `ppr`
  page. `fast build` does not pre-render a static page that uses a flow, and
  `buildStaticPages()` fails for one, since no server would be behind the file.

## Compared with

|                                    | Fast                                      | Next.js                                                   | Astro          | TanStack Start |
| ---------------------------------- | ----------------------------------------- | --------------------------------------------------------- | -------------- | -------------- |
| Multi-step activity                | `flow()`: states, events, timers, effects | None built in; Vercel Workflow or a queue such as Inngest | None built in  | None built in  |
| Where runs live                    | The app's own database                    | The workflow service's store                              | Yours to build | Yours to build |
| Follow-up emails and timeouts      | `after`, rows that fire after downtime    | Cron or the workflow service                              | Cron           | Cron           |
| Exactly one code per click         | Event ids plus effect keys                | By hand                                                   | By hand        | By hand        |
| App writes in the same transaction | `db.write()`                              | No                                                        | No             | No             |
| Changing the code mid-run          | Pinned versions, `fast flows upgrade`     | Vercel Workflow pins to the deployment                    | n/a            | n/a            |
| Testing with time                  | `testFlow` with a fake clock              | The service's test tools                                  | n/a            | n/a            |

Vercel Workflow writes an activity as a function replayed from an event log, which
suits long scripts and agent loops. A flow declares states instead, which suits a
person stepping through screens plus the emails that follow, and needs nothing beyond
the database.

## Examples

### Sign-in, end to end (the blog starter)

The blog starter (`bun create fast --template blog`) signs people in with three flows: the
sign-in itself, a "was this you?" email after a new device signs in, and onboarding
emails for a new account. The files below are the starter's, shortened only where noted.

```text
flows/login.flow.ts        identify -> password | otp | create -> done; locked; expired
flows/new-device.flow.ts   the approve link in the new-device email
flows/onboarding.flow.ts   welcome, nudge after 1 h, follow-up after 3 days
lib/mail.ts                one send(), a transport chosen by MAIL_TRANSPORT
routes/login/index.tsx     login.use() and a Switch over run.state
```

**The flow.** An unknown email goes to `create` (sign-up lives in the flow), a known one
to `password`, or to `otp` when the account prefers codes. A right password on a device
the account has not used goes to `otp` too. Five wrong tries go to `locked` for 15
minutes. The code is never stored: it is derived from a nonce saved with the step, and
`resend` makes a new nonce, so re-entering `otp` sends a new code. Wrong passwords and codes
are counted per address in the app's database, not in the run, so going back or clearing the
cookie does not reset them; codes sent are capped per address the same way. Each try is claimed
in the database before the password is checked, so parallel guesses get at most 5 checks. The
trade-off of per-address limits: anyone who knows an address can pause its sign-in for 15
minutes. A try still being checked after 30 seconds (a crash mid-check) stops counting. The
claim is not part of the step, so a handler the engine runs again after a conflict can count
one guess twice: stricter, never looser.
`identify` tells whether an account exists, a choice the starter makes so sign-up needs no page
of its own; to hide it, send every address to `password` (an unknown one fails like a wrong
password) and sign up elsewhere.

```ts
// flows/login.flow.ts. findAccount, signIn, maskEmail and the other helpers are the
// starter's own, in lib/accounts.server.ts, lib/mail.ts and session.ts; the email texts and
// the cap on codes sent per address are cut.
export const login = flow("login", {
  data: z.object({
    email: z.string().default(""),
    userId: z.number().optional(),
    lockNotice: z.boolean().default(false),
    newDevice: z.boolean().default(false),
    created: z.boolean().default(false),
    codeNonce: z.string().optional(),
  }),
  from: "page",
  per: "visitor",
  idle: "30m",
  initial: "identify",
  urls: false,
  effects: {
    sendCode: ({ to, nonce, link }: { to: string; nonce: string; link: string }, { key }) =>
      send({ to, subject: `Your sign-in code: ${signInCode(nonce)}`, text: `...${link}` }, { key }),
    lockNotice: ({ to }: { to: string }, { key }) =>
      send({ to, subject: "Sign-in paused for 15 minutes", text: "..." }, { key }),
  },
  // The page sees this and nothing else of `data`.
  view: ({ data }) => ({ identifier: data.email === "" ? null : maskEmail(data.email) }),
  states: {
    identify: {
      title: "Sign in",
      on: {
        submit: {
          input: z.object({ email: Email }),
          handle({ input, to, request }) {
            const account = findAccount(input.email);
            const fresh = { email: input.email, created: false, lockNotice: false };
            if (account === null) return to("create", fresh);
            if (isLocked(input.email)) return to("locked", fresh);
            const patch = {
              ...fresh,
              userId: account.id,
              newDevice: !knownDevice(account.id, deviceIdFrom(request)),
            };
            if (mailReady() && account.prefersCode)
              return to("otp", { ...patch, codeNonce: newCodeNonce() });
            return to("password", patch);
          },
        },
      },
    },
    create: {
      title: "Create your account",
      on: {
        submit: {
          input: z.object({
            password: z.string().min(6, "A password needs 6 or more characters."),
          }),
          async handle({ input, data, to, fail }) {
            const account = await createAccount(data.email, input.password);
            if (account === null) return fail({ password: "That email was just registered." });
            return to("done", { userId: account.id, created: true });
          },
        },
        back: "identify",
      },
    },
    password: {
      title: "Enter your password",
      on: {
        submit: {
          input: z.object({ password: z.string().min(1, "Enter your password.") }),
          async handle({ input, data, to, fail }) {
            // Counted per address in the app's database, so back or a new cookie resets nothing,
            // and claimed before the slow check, so parallel guesses cannot all slip under 5.
            const tried = claimTry(data.email);
            if (tried.kind === "locked") return to("locked");
            if (tried.kind === "busy")
              return fail({ password: "Too many tries at once, try again" });
            // checkTry settles the try as a failure when the check throws, then rethrows.
            if (await checkTry(tried, () => checkPassword(data.userId!, input.password))) {
              releaseTry(tried);
              if (data.newDevice && mailReady()) return to("otp", { codeNonce: newCodeNonce() });
              return to("done");
            }
            const failures = failTry(tried);
            if (failures >= 5) return to("locked", { lockNotice: true });
            return fail({ password: `Wrong password, ${5 - failures} tries left` });
          },
        },
        useOtp: { handle: ({ to }) => to("otp", { codeNonce: newCodeNonce() }) },
        back: "identify",
      },
    },
    otp: {
      title: "Check your email",
      enter: ({ data, effect, link }) =>
        effect("sendCode", {
          to: data.email,
          nonce: data.codeNonce!,
          link: link("viaLink", { otherDevice: "code" }), // another device shows a code to type here
        }),
      after: { "10m": "identify" },
      on: {
        verify: {
          input: z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code.") }),
          async handle({ input, data, to, fail }) {
            const tried = claimTry(data.email);
            if (tried.kind !== "claimed")
              return tried.kind === "locked" ? to("locked") : fail({ code: "Try again" });
            if (await checkTry(tried, () => codeMatches(data.codeNonce, input.code))) {
              releaseTry(tried);
              return to("done");
            }
            const failures = failTry(tried);
            if (failures >= 5) return to("locked", { lockNotice: true });
            return fail({ code: `That code is not right, ${5 - failures} tries left` });
          },
        },
        resend: { cooldown: "30s", handle: ({ to }) => to("otp", { codeNonce: newCodeNonce() }) },
        back: "identify",
        viaLink: { from: "server", handle: "done" }, // link() needs a server-only event
      },
    },
    locked: {
      title: "Too many tries",
      enter: ({ data, effect }) => {
        if (data.lockNotice) effect("lockNotice", { to: data.email }); // once, when this run locked it
      },
      after: { "15m": "identify" },
    },
    done: {
      final: true,
      title: "Signed in",
      redirect: "/",
      async enter({ data, request, start }) {
        const account = accountById(data.userId!)!;
        await signIn(account); // the session cookie rides on the event's answer
        rememberDevice(
          account.id,
          deviceIdFrom(request) ?? newDeviceCookie(),
          deviceLabel(request),
        );
        if (data.newDevice) {
          await start(newDeviceCheck, {
            checkId: crypto.randomUUID(),
            userId: account.id,
            email: account.email,
            device: deviceLabel(request),
          });
        }
        if (data.created)
          await start(onboarding, { userId: String(account.id), email: account.email });
      },
    },
  },
});
```

`done.enter` runs inside the request that applied the event, so `Fast.server.cookies`
reaches that browser: the starter's `signIn()` signs a session and sets its cookie there,
on the JSON answer or on a plain form's 303. A link applied on another device signs in
that device, for the same reason. Without a mail transport (`mailReady()` false) the
starter skips the code steps and the emails, so password sign-in still works.

**After the sign-in.** The new-device email is its own flow, one run per sign-in, keyed by
a random id. Its approve link answers with `{ approved }`; No locks the account and moves
every earlier session's cut-off, which the starter's `session.get()` checks:

```ts
// flows/new-device.flow.ts
export const newDeviceCheck = flow("new-device", {
  data: z.object({
    checkId: z.string(),
    userId: z.number(),
    email: z.string(),
    device: z.string(),
  }),
  per: ({ checkId }: { checkId: string }) => checkId,
  page: "/",
  initial: "asking",
  effects: {
    ask: ({ to, device, link }: Ask, { key }) =>
      send({ to, subject: "New sign-in", text: `...${link}` }, { key }),
  },
  states: {
    asking: {
      enter: ({ data, effect, link }) =>
        effect("ask", {
          to: data.email,
          device: data.device,
          link: link("answer", { otherDevice: "approve", expires: "7d" }),
        }),
      after: { "7d": "unanswered" },
      on: {
        answer: {
          input: z.object({ approved: z.boolean() }),
          handle: ({ input, data, to }) => {
            if (input.approved) return to("kept");
            secureAccount(data.userId); // lockedAt, and sessionsValidAfter = now
            return to("secured");
          },
        },
      },
    },
    kept: { final: true },
    secured: { final: true },
    unanswered: { final: true },
  },
});
```

Onboarding is the schedule from the example below. Publishing a first article ends it,
and only a live run is told: `send()` to a key with no run would start one.

```ts
// routes/api/articles/index.ts, after a published insert
const ref = { user: String(userId) };
if ((await onboarding.get(ref)) !== null) await onboarding.send(ref, "finished");
```

**The page.** A `Switch` over `run.state`, one form per event. Every form posts without
JavaScript; with it, the handle sends the same form as JSON. A loader tells the page
whether codes can be sent at all:

```tsx
// routes/login/index.tsx (two of the six steps shown)
export async function loader(): Promise<{ codes: boolean }> {
  return { codes: mailReady() };
}

export default function Login({ data }: PageProps<typeof loader>) {
  const run = login.use();
  return (
    <div>
      <Switch on={run.state}>
        <Match is={["identify", "done", "expired"]}>
          <section>
            <h1>Sign in</h1>
            <p>
              {run.state === "expired"
                ? `This sign-in expired, start again (${run.view.identifier}).`
                : ""}
            </p>
            <form action={run.event("submit")}>
              <input name="email" type="email" autocomplete="username" />
              <p>{run.errors.email ?? ""}</p>
              <Button type="submit" disabled={run.isPending("submit")}>
                Continue
              </Button>
            </form>
          </section>
        </Match>
        <Match is="otp">
          <section>
            <h1>Check your email</h1>
            <p>We sent a 6-digit code to {run.view.identifier}.</p>
            <form action={run.event("verify")}>
              <input name="code" inputmode="numeric" autocomplete="one-time-code" />
              <p>{run.errors.code ?? ""}</p>
              <Button type="submit" disabled={run.isPending("verify")}>
                Verify
              </Button>
            </form>
            <form action={run.event("resend")}>
              <Button type="submit" disabled={!run.can("resend")}>
                {run.cooldown("resend") > 0
                  ? `Resend in ${run.cooldown("resend")}s`
                  : "Send a new code"}
              </Button>
            </form>
          </section>
        </Match>
        <Match is="locked">
          <section>
            <h1>Too many tries</h1>
            <p>Try again in {Math.max(1, Math.ceil((run.timeLeft ?? 0) / 60))} minutes.</p>
          </section>
        </Match>
      </Switch>
      <p aria-live="polite">
        {run.slow ? "Still working..." : ""}
        {run.notice ?? ""}
      </p>
      <Show when={run.error === "offline"}>
        <p>
          You are offline.{" "}
          <button type="button" onClick={() => run.retry()}>
            Try again
          </button>
        </p>
      </Show>
    </div>
  );
}
```

Each step's `h1` is what takes focus when the step changes, and its state's `title` is
announced and becomes the page title ("Check your email | Blog").

**Mail.** The starter has no provider. `lib/mail.ts` has one `send({ to, subject, text },
{ key })` and a transport chosen by `MAIL_TRANSPORT`: `outbox` (the default outside
production) prints each message and writes it to `.fast/outbox/<id>.json`, named by the
effect's key so a retry rewrites it; `none` (the default in production) sends nothing, and
`fast start` says so in one line. Add a transport for a real provider and pass `key` on as
its idempotency key; the starter's README shows one. Emails carry links, so set
`server.origin` before sending mail in production. The starter's e2e reads the outbox as
its mailbox to type codes and open links.

### The order that was paid after it was cancelled

```ts
const Paid = z.object({ paymentId: z.string() });

export const order = flow("order", {
  data: z.object({
    orderId: z.string(),
    userId: z.string(),
    total: z.number(),
    paymentId: z.string().optional(),
  }),
  per: ({ orderId }: { orderId: string }) => orderId,
  external: ["paid"],
  initial: "checkout",
  effects: {
    createPayment: ({ orderId, amount }: { orderId: string; amount: number }, { key }) =>
      payments.create({ orderId, amount, idempotencyKey: key }),
    refund: ({ paymentId }: { paymentId: string }, { key }) =>
      payments.refund(paymentId, { idempotencyKey: key }),
  },
  states: {
    checkout: { on: { pay: { from: "page", handle: "paying" }, paid: ignore } },
    paying: {
      enter: ({ data, effect }) =>
        effect("createPayment", { orderId: data.orderId, amount: data.total }),
      after: { "15m": "cancelled" },
      on: {
        paid: {
          input: Paid,
          handle: ({ input, to }) => to("paid", { paymentId: input.paymentId }),
        },
      },
    },
    cancelled: {
      // The bank confirmed after the timer gave up. The money is real: give it back.
      on: {
        paid: {
          input: Paid,
          handle: ({ input, to }) => to("refunded", { paymentId: input.paymentId }),
        },
      },
    },
    paid: { on: { paid: ignore } },
    refunded: {
      final: true,
      enter: ({ data, effect }) => effect("refund", { paymentId: data.paymentId! }),
    },
  },
});
```

```ts
it("a payment that lands after the 15-minute cancel is refunded", async () => {
  const t = testFlow(order, { data: { orderId: "o1", userId: "u1", total: 2400 } });
  await t.send("pay", undefined, { sender: "page" });
  await t.advance("15m");
  expect(t.state).toBe("cancelled");

  await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_1" });
  await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_1" }); // the provider's retry
  expect(t.state).toBe("refunded");
  expect(t.effects.names().filter((name) => name === "refund")).toHaveLength(1);
});
```

### Onboarding emails as a schedule

```ts
export const onboarding = flow.steps(
  "onboarding",
  {
    data: z.object({ userId: z.string() }),
    per: "user",
    userKey: "userId",
    until: "finished",
    effects: { welcome, nudge, followUp },
  },
  [
    ({ data, effect }) => effect("welcome", data),
    "1h",
    ({ data, effect }) => effect("nudge", data),
    "3d",
    ({ data, effect }) => effect("followUp", data),
  ],
);

await onboarding.start({ userId }); // idempotent per user
await onboarding.send({ user: userId }, "finished"); // pending emails are cancelled
```

### A reviewers' queue with an SLA

```ts
review: {
  after: { "48h": { effect: "escalate" } },   // one escalation; the case stays in review
  on: {
    approve: { from: "server", handle: "bank" },
    reject: { from: "server", input: Reason, handle: ({ input, to }) => to("rejected", { reason: input.reason }) },
  },
},

const queue = await seller.list({ state: "review", order: "oldest", limit: 50 });
const result = await seller.send({ user: userId }, "approve", undefined, { actor: reviewer.id });
if (!result.applied) return `Another reviewer already moved this to ${result.state}`;
```

### A stale answer from an outside check

Give each request to an outside system a reference the flow can match, and drop
answers for a request that has since been replaced:

```ts
idvResult: {
  from: "server",
  handle({ input, data, to, ignore }) {
    if (input.reference !== `${data.userId}:${data.attempt}`) return ignore();
    return input.outcome === "clear" ? to("bank") : to("review");
  },
},
```
