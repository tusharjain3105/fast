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
| U10 | Server restarted mid-login | Nothing visible; the next click works | The run lives in the database, not in memory |
| U11 | Deploy during login | Nothing visible, or a clear restart if the step they were on was removed | Runs record their version; removed states need a `migrate` |
| U12 | Opened the email link on another device | That device continues the same run, or is told the link belongs to another sign-in | Links carry a signed token for the run and event |
| U13 | Outage when an email was due | The email arrives once, late, after recovery | Overdue timers fire on boot; effects are keyed, so they are not sent twice |
| U14 | Finished onboarding early | No more nudges | `finished` moves the run on; leaving cancels its timers |
| U15 | Screen reader user | Moving to a new step moves focus to its heading and announces it | The run handle exposes the step change; Fast's `Switch` moves focus |

## Wording the flow should make easy

- Every state can have a title, which is used for the page title and the announcement.
- `fail()` messages show next to the field they name. The docs give examples that never reveal whether an account exists, unless the app chooses to.
- An expired or ended run tells the person what to do next. It never shows a bare 404.
