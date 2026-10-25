# 03. User experience

The end user never sees "a flow". They see a login that behaves, every time. Each row below is a requirement and becomes an e2e test.

| # | Situation | What the person sees | How the flow makes it so |
|---|---|---|---|
| U1 | Refresh on the code screen | The code screen, already rendered: no first step, no flash, no spinner | The run id is in a cookie; SSR renders the run's current state |
| U2 | Double click "Continue", or a slow network retry | One code sent; the button shows pending | The event id is created once per submit, so the server applies it once |
| U3 | Back button after moving on | The current step, not a stale form; or the earlier step, if it allows going back | The page renders from the run, not from history; `back` is an event the state may offer |
| U4 | Two tabs open | Both show the same step; acting in one updates the other | Run updates are pushed to every open page for that run |
| U5 | JavaScript off or failed to load | The same steps as plain forms; errors are shown next to fields | Events are form posts (PRD-49); the redirect lands on the re-rendered step |
| U6 | Wrong code | "That code is not right" under the field, the code kept, tries left shown | `fail()` keeps the state and returns field errors |
| U7 | Too many tries | A clear lock message with the time left; one email about it | The `locked` state, its timer, and an effect sent once |
| U8 | Resend pressed repeatedly | A countdown; at most one code per 30 s | `cooldown` on the event |
| U9 | Left for an hour, came back | "This sign-in expired, start again", with the identifier kept | `idle` moves the run to `expired`; the page renders that state |
| U10 | Server restarted mid-login | Nothing visible; the next click works | The run lives in the database, not in memory. Cost: about 0.08 ms per step on SQLite (see Speed in 04) |
| U11 | Deploy during login | Nothing visible, or a clear restart if the step they were on was removed | Runs record their version; removed states need a `migrate` |
| U12 | Opened the email link on another device | Depends on the link type; never a bare error, never a silent sign-in of a device the person cannot see | A single-use link token; the flow says what another device may do (see U12 in detail) |
| U13 | Outage when an email was due | The email arrives once, late, after recovery | Overdue timers fire on boot; effects are keyed, so they are not sent twice |
| U14 | Finished onboarding early | No more nudges | `finished` moves the run on; leaving cancels its timers |
| U15 | Screen reader user | Moving to a new step moves focus to its heading and announces it | The run handle exposes the step change; Fast's `Switch` moves focus |
| U16 | Slow network on "Continue" | The button shows pending at once; after 8 s a "Still working" note; never a second code | Same event id on every resend; `run.pending`, `run.slow` |
| U17 | Connection drops mid-step | "You're offline" with a retry; it resends by itself when back online and moves on once | Resend with the same id; `run.error`, `run.retry()` |
| U18 | Stale tab acts after another tab moved on | The current step, with "This step was already completed" | 409 with the current state; `run.notice` |

## U12 in detail: an email link opened somewhere else

Typing a code on the device that started the sign-in always works, wherever the code was read; links are an optional extra. A login run lives in the browser that started it (the run cookie). Email links break that: a person starts on a laptop and opens the email on a phone. Three kinds of link appear in a login flow, and each needs a different answer.

| Link | Example | Opened in the same browser | Opened on another device |
|---|---|---|---|
| Continue | "Sign in with this link" instead of typing the code | Applies the event, the page moves on, like typing the code | Signs in **this** device, and the starting tab shows "Finished on another device, send a new link to sign in here". Or, with `otherDevice: "code"`, shows a 6-digit code to type on the starting device |
| Approve | New-device email: "Was this you? Chrome on Mac, Pune, 10:42" | Same as other device | Shows the requesting device, place and time, with "Yes, it was me" and "No, secure my account". The answer moves the waiting run on the other device |
| Plain | Onboarding email "finish your profile" | An ordinary page link, not part of the run | Same |

Why a continue link never signs in the *starting* device from a click elsewhere: an attacker can start a sign-in with someone else's email on their own laptop. If the victim's click signed in the device that started the run, the attacker would be in. Signing in the device that clicked is safe, because only the mailbox owner can click.

Rules that hold for every link:

- **The token is random and single-use**, stored hashed with its run, event and expiry (15 minutes by default). The URL holds no run id or user id.
- **Opening a link never applies the event.** A GET shows a page with a button; the button posts the event. Mail scanners (Outlook Safe Links, Gmail previews) open links before the person does, and must not sign anyone in or use up the link.
- **A second click is harmless.** The event id is derived from the token, so G1 returns the first result: "You already signed in with this link".
- **An expired or used link explains itself** and offers to start again on this device, with the identifier kept.
- **The starting tab updates live** when the run moves on elsewhere (U4's push).

In the flow it is one helper:

```ts
otp: {
  enter: ({ data, effect, link }) =>
    effect("send-code", () => sendOtp(data.accountId!, {
      link: link("verify", { expires: "15m", otherDevice: "continue-here" }),   // or "code", or "approve"
    })),
```

## Wording the flow should make easy

- Every state can have a title, which is used for the page title and the announcement.
- `fail()` messages show next to the field they name. The docs give examples that never reveal whether an account exists, unless the app chooses to.
- An expired or ended run tells the person what to do next. It never shows a bare 404.
