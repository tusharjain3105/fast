# 01. The problem

One activity the user thinks of as a single thing ("log in", "check out", "verify my phone") is, for the developer, several requests, a few branches, and side effects that happen now, in an hour, and in three days. Nothing in a web framework models it as one thing, so each app rebuilds it from parts.

## Login, as it is usually built

1. `POST /login/identify`: validate the email, username or phone; look the account up; decide password or OTP.
2. `POST /login/otp/send`: generate a code, store it with an expiry, send it. Rate limit resends.
3. `POST /login/otp/verify` or `POST /login/password`: check it, count failures, lock after N.
4. New-device check: compare a device cookie or fingerprint; maybe require a second factor.
5. Create the session.
6. Side effects: "new sign-in" email now; for a first login, the onboarding email within an hour; a follow-up in three days unless they already finished onboarding.

The state that ties these together lives in five places: a session flag ("identified as X"), an OTP row, a failure counter, a device cookie, and a job queue for the emails. Each is written by a different handler.

## What goes wrong (developer side)

| Failure | Why it happens |
|---|---|
| Two OTPs sent | Double click, or a retry after a slow response; the send handler is not idempotent |
| Step skipped | `/login/otp/verify` is callable without having passed `/login/identify` unless every handler re-checks the previous step |
| Lost follow-up email | It was an in-memory timer or a queue job that died with the process during a deploy |
| Follow-up sent after it stopped making sense | Nobody cancelled the job when onboarding finished |
| A queue, a worker and cron to run | Scheduling needs infrastructure the app did not otherwise need (Redis, BullMQ, a cron host) |
| Hard to test | The flow spans handlers and time; tests mock the clock, the queue and the email sender separately |
| Hard to see | "Where is this user stuck?" needs a log search across handlers |
| Hard to change | Adding a step means editing every handler that checks the order, and runs already in flight break |

## What goes wrong (end-user side)

| Situation | Typical result |
|---|---|
| Refresh on the OTP screen | Back to "enter your email", or the page flashes the first step before jumping |
| Back button | Shows a step that no longer applies; submitting it errors |
| Two tabs | One tab is stale; actions there fail with a generic error |
| Slow network, click again | Duplicate code, or "code expired" because the second send replaced the first |
| Server restarted mid-flow | Starts over |
| Opened the email link on another device | That device knows nothing about the flow |
| Came back tomorrow | Unclear state: half logged in, an old code, a stale screen |
| Outage at 10:00 | The 10:00 reminder never arrives, or arrives twice after recovery |

## What a developer wants

- Write the activity once, in one file, in the order a person reads it.
- Each step only reachable from the right previous step, by construction.
- Retries and double clicks are harmless without thinking about it.
- "Send this in an hour" is one line and survives restarts and deploys.
- Cancel pending follow-ups by just moving on.
- Test the whole thing, time included, in a unit test.
- See every run, where it is, what it did, and retry a failed effect, in Studio.
- No queue, no worker, no cron to deploy.

## What an end user wants

- Refresh, back, a second tab, or tomorrow: the page is where they left it, or tells them plainly that it expired and what to do.
- Clicking twice never does a thing twice.
- Emails arrive once, on time, and stop when they no longer apply.

## Why the existing answers are not enough

- **Job queues** (BullMQ and similar) solve "run later" but not "which step is this user on", and need Redis and a worker.
- **Replayed durable functions** (the model behind Vercel's workflow kit and Temporal) make long-running code durable by re-running it from a log. They are powerful, but a newcomer must learn which code may run twice, why `Date.now()` and random values need wrappers, and why the function body is not where state lives. That is the "confusing for a newbie" part.
- **Client state machines** (XState) model the steps well but live in the browser: they do not survive a refresh by themselves, cannot schedule an email, and the server still has to re-check everything.

Fast can join the two halves: the machine is declared once on the server, and the page holds a typed, reactive view of it.
