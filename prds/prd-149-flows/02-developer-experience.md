# 02. Developer experience

Everything below is proposed API, written to be read and argued with. Names are placeholders (see question Q1 in 05).

## The rules a developer has to learn

1. A flow is a set of **states**. Each state lists the **events** it accepts.
2. An event handler is ordinary async code. It returns the next state with `to(...)`, or rejects the input with `fail(...)`.
3. Anything that talks to the outside world (email, SMS, payment) is named once in the flow's `effects` and queued with `effect(name, args)`. The args are plain JSON saved with the step, so a queued email still goes out after a crash. It runs after the step is saved, and is retried if it fails.
4. `after: { "1h": "nextState" }` moves on by itself. Leaving the state cancels it.
5. The page reads the run with `login.use()`. It only offers the events the current state allows, and only events marked `from: "page"` (per event, or once for the whole flow). Everything else is server-only.

There is no rule about which code may run twice, and no wrapper for `Date.now()`: a handler runs once per event, like a request handler.

## Login, end to end

```ts
// flows/login.flow.ts   (server-only: the client build replaces it with a typed handle, like .server.ts)
import { flow } from "@fast/core/flow";
import { z } from "zod";
import { onboarding } from "./onboarding.flow";

export const login = flow("login", {
  // Data saved with each run. Server-only: the page never sees it unless `view` exposes it.
  data: z.object({
    accountId: z.string().optional(),
    method: z.enum(["password", "otp"]).optional(),
    attempts: z.number().default(0),
    newDevice: z.boolean().default(false),
  }),
  from: "page",       // every event here comes from the login page; the default is server-only
  per: "visitor",     // one run per browser (HttpOnly cookie); "user" = one per signed-in user
  idle: "30m",        // untouched this long -> `expired`
  initial: "identify",

  // Outside calls, named once. Queued with effect(name, args); args are JSON, saved with the step.
  // `key` is stable across retries, so a provider that accepts one sends exactly once.
  effects: {
    sendCode: ({ accountId }: { accountId: string }, { key }) => sendOtp(accountId, { idempotencyKey: key }),
    lockEmail: ({ accountId }: { accountId: string }) => sendLockNotice(accountId),
    newDeviceEmail: ({ accountId }: { accountId: string }) => sendNewSignInEmail(accountId),
  },

  // What the page may see. Nothing else crosses to the browser.
  view: ({ data, account }) => ({ method: data.method, maskedContact: account?.masked }),

  states: {
    identify: {
      on: {
        submit: {
          input: z.object({ identifier: z.string().trim().min(3) }),
          rateLimit: { window: "1m", max: 10 },
          async handle({ input, to, fail, request }) {
            const account = await findAccount(input.identifier);   // email, username or phone
            if (!account) return fail({ identifier: "No account with that email, username or phone" });
            const newDevice = !(await knownDevice(account.id, request));
            return to(account.prefersOtp ? "otp" : "password", { accountId: account.id, method: account.prefersOtp ? "otp" : "password", newDevice });
          },
        },
      },
    },

    password: {
      on: {
        submit: {
          input: z.object({ password: z.string().min(1) }),
          async handle({ input, data, to, fail }) {
            if (await checkPassword(data.accountId!, input.password)) return to(data.newDevice ? "otp" : "done");
            const attempts = data.attempts + 1;
            if (attempts >= 5) return to("locked", { attempts });
            return fail({ password: `Wrong password, ${5 - attempts} tries left` }, { attempts });
          },
        },
        useOtp: { handle: ({ to }) => to("otp", { method: "otp" }) },
        back: { handle: ({ to }) => to("identify") },
      },
    },

    otp: {
      // Runs on every entry into `otp`, after the step is saved. Exactly one code per entry,
      // however many times the click that caused it was retried.
      enter: ({ data, effect }) => effect("sendCode", { accountId: data.accountId! }),
      after: { "10m": "identify" },                         // the code expired: start over, cancelled on leaving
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
        resend: { cooldown: "30s", handle: ({ to }) => to("otp") },   // re-entering sends a fresh code
        back: { handle: ({ to }) => to("identify") },
      },
    },

    locked: {
      enter: ({ data, effect }) => effect("lockEmail", { accountId: data.accountId! }),
      after: { "15m": "identify" },
    },

    done: {
      final: true,
      async enter({ data, effect, session, start, request }) {
        await session.signIn(data.accountId!);
        if (data.newDevice) {
          await rememberDevice(data.accountId!, request);
          effect("newDeviceEmail", { accountId: data.accountId! });
        }
        await start(onboarding, { userId: data.accountId! });   // no-op if this user already has one
      },
      redirect: "/app",
    },
  },
});
```

### Onboarding emails: the schedule as its own flow

```ts
// flows/onboarding.flow.ts
export const onboarding = flow("onboarding", {
  data: z.object({ userId: z.string() }),
  per: "user",
  userKey: "userId",                                 // start({ userId }) keys the run by that user
  effects: {
    welcome: ({ userId }: { userId: string }, { key }) => mail.welcome(userId, { idempotencyKey: key }),
    nudge: ({ userId }: { userId: string }) => mail.nudge(userId),
    followUp: ({ userId }: { userId: string }) => mail.followUp(userId),
  },
  initial: "welcome",
  on: { finished: "done" },                          // from any state: the user completed onboarding
  states: {
    welcome:  { enter: ({ data, effect }) => effect("welcome", data),  after: { "1h": "nudge" } },
    nudge:    { enter: ({ data, effect }) => effect("nudge", data),      after: { "3d": "followUp" } },
    followUp: { enter: ({ data, effect }) => effect("followUp", data) },
    done:     { final: true },
  },
});

// Anywhere on the server, when the user finishes the checklist:
await onboarding.send({ user: userId }, "finished");  // pending nudge and follow-up are cancelled by leaving the state
```

The same schedule as a linear shorthand (compiles to the states above):

```ts
export const onboarding = flow.steps("onboarding", { data: z.object({ userId: z.string() }), per: "user", userKey: "userId", until: "finished", effects: { welcome, nudge, followUp } }, [
  ({ data, effect }) => effect("welcome", data),
  "1h",
  ({ data, effect }) => effect("nudge", data),
  "3d",
  ({ data, effect }) => effect("followUp", data),
]);
```

## The page

```tsx
// routes/login.tsx
import { login } from "../flows/login.flow";

export default function Login() {
  const run = login.use();   // SSR renders the run's current state; hydration adopts it; updates are reactive

  return (
    <Switch on={run.state}>
      <Match is="identify">
        <form action={run.event("submit")}>                     {/* works without JavaScript (PRD-49) */}
          <input name="identifier" autocomplete="username" />
          <p>{run.errors.identifier}</p>
          <button disabled={run.pending}>Continue</button>
        </form>
      </Match>
      <Match is="otp">
        <p>We sent a code to {run.view.maskedContact}</p>
        <form action={run.event("verify")}>
          <input name="code" inputmode="numeric" autocomplete="one-time-code" />
          <p>{run.errors.code}</p>
        </form>
        <button onClick={() => run.send("resend")} disabled={!run.can("resend")}>
          Resend {run.cooldown("resend") > 0 ? `in ${run.cooldown("resend")}s` : ""}
        </button>
      </Match>
      <Match is="password">...</Match>
      <Match is="locked"><p>Too many tries. Try again in {run.timeLeft} minutes.</p></Match>
    </Switch>
  );
}
```

What the types give you:

- `run.state` is `"identify" | "password" | "otp" | "locked" | "done"`.
- `run.send("verify", { code })` only type-checks while `run.state` is `"otp"`, and `code` is typed from the schema.
- `run.errors.code` exists because `verify`'s schema has `code`.
- `run.view` is exactly what `view()` returns. `data` never reaches the browser.

## What `run.state` is before anything happens (approved in PRD-150)

`run.state` is never `undefined` and there is no `"loading"` state. The route is server-rendered, so the page always starts with the real state.

| Situation | `run.state` on first render | Row in the database? |
|---|---|---|
| First visit, no run yet | The flow's `initial` (`"identify"`) | No. A run is created by its first event, so page views and bots create nothing |
| A run in progress | Its current state, from the database | Yes |
| The run ended | Its final state (`"done"`) until it is cleaned up, then `initial` again | Yes, until retention ends |
| Idle too long | `"expired"`, a built-in state every flow with `idle` gets | Yes |
| `per: "user"` with nobody signed in | The route's auth rule applies first (redirect to login); `use()` throws if reached anyway | No |
| A keyed run that does not exist or fails `access()` | The page 404s | No |
| Client-side navigation to the page | Same as above: the server partial carries the state with the HTML | |

## On a static, ISR or PPR page

A flow is per visitor or per user, and a cached page is the same for everyone, so the flow part must be rendered per request.

| Page mode | What happens |
|---|---|
| `ssr` | Works as described |
| `ppr` (recommended for a mostly static page) | Wrap the flow in `<Dynamic>`. The shell is cached; the flow hole renders the visitor's current state on every request, so refresh still lands on the right step |
| `static` or `isr` without a hole | Still correct: `use()` reads the run cookie or session, so Fast's existing BYPASS rule renders the page per request (`X-Fast-Cache: BYPASS`) and `fast dev` warns with the `<Dynamic>` fix. The page is just not cached |
| Prebuilt HTML with no Fast server behind it | Not supported: events, timers and effects need `fast start`. The build fails for a page that uses a flow |

There is deliberately no "render `initial` at build time and switch after load" mode: a visitor on the code step would see the first step flash on every refresh (U1).

```tsx
export const renderMode = "ppr";

export default function Login() {
  return (
    <Layout>                                   {/* cached shell */}
      <Dynamic fallback={<LoginSkeleton />}>
        <LoginSteps />                         {/* calls login.use(); rendered per request */}
      </Dynamic>
    </Layout>
  );
}
```

## Slow or flaky network (approved in PRD-150)

The server decides every step, so the page never guesses the next state. What it does while waiting:

| What the network does | What the page does |
|---|---|
| Slow answer | `run.pending` (or `run.pending("verify")`) is true at once; buttons bound to it disable. After 8 s `run.slow` turns true for a "Still working" note. The state stays put until the server answers |
| Request fails (offline, timeout, 5xx) | The client resends the **same event id** 3 times with backoff, so a step applied but unanswered is not applied twice. Then `run.error` is `"offline"` and `run.retry()` resends it, also on the browser's `online` event |
| Response lost after the server applied it | The resend gets the stored result (G1): one code sent, the page moves on |
| Clicked before JavaScript loaded | The form posts natively (PRD-49) with a hidden event id; a second native submit carries the same id |
| Two quick clicks of different events (`back`, then `submit`) | Sends from one page are queued per run, in order |
| The tab was stale (the run moved on in another tab) | The server answers 409 with the current state and view; the page switches to it and shows `run.notice`: "This step was already completed" |
| Live updates drop and reconnect | Each push carries `rev`; older pushes are ignored, and a reconnect fetches the current `rev` |
| Countdowns (`cooldown`, `timeLeft`) | Computed from the server's due time and the server clock offset, not a local counter, so a slow answer does not skew them |

## Starting and reaching runs from the server

```ts
await onboarding.start({ userId });                    // idempotent per run key
await onboarding.send({ user: userId }, "finished");   // from a webhook, an rpc(), another flow
const r = await onboarding.get({ user: userId });      // { state, data, history } for admin pages
```

## Testing, time included

```ts
import { testFlow } from "@fast/core/testing";

it("locks after five wrong codes and unlocks after 15 minutes", async () => {
  const t = testFlow(login, { effects: "record" });        // fake clock, in-memory store, effects recorded not run
  await t.send("submit", { identifier: "ada@example.com" });
  expect(t.state).toBe("otp");
  expect(t.effects.names()).toEqual(["send-code"]);

  for (let i = 0; i < 5; i++) await t.send("verify", { code: "000000" });
  expect(t.state).toBe("locked");

  await t.advance("15m");
  expect(t.state).toBe("identify");
});

it("a retried submit sends one code", async () => {
  const t = testFlow(login, { effects: "record" });
  await t.send("submit", { identifier: "ada@example.com" }, { eventId: "e1" });
  await t.send("submit", { identifier: "ada@example.com" }, { eventId: "e1" });   // the retry
  expect(t.effects.names()).toEqual(["send-code"]);
});
```

## Seeing it: Studio and the CLI

- **Graph:** drawn from the definition (states, events, timers), with the share of runs sitting in each state.
- **Runs:** search by user or run id. A run's timeline shows each event with its input (secrets masked), each state change, effects with their attempts, and pending timers with their due time.
- **Actions:** retry a failed effect, cancel a run, send an event. In dev only, move a run's clock forward.

```bash
fast flows                       # flows, runs per state, failing effects
fast flows show run_7Kq2         # one run's timeline
fast flows retry run_7Kq2 send-code
fast flows advance run_7Kq2 1h   # dev only
```

## What the developer did not have to build

- A session flag for "identified as X".
- An OTP table with expiry, a failure counter or a lockout table.
- A queue, a worker or a cron entry for the emails.
- Code to cancel follow-ups.
- Step-order checks in every handler.
- Idempotency keys.
